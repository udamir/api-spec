// Followed path rules (design chapter 16 §16.5.4): where a `follow: "resolved"` position goes at a `$ref` object of
// the walked data. Spectral's resolved tree is api-ref-bundler's cut-mode dereference (resolver `resolve.ts`, D-09), so
// the decisions are that dereference's (`emit-cut.ts` of api-ref-bundler 1.1.0, MIT), taken on the bundle without
// building the tree: a local `$ref` is replaced by its target (siblings ignored) unless it points at an ancestor of
// its location, lies on a cycle of the stem graph or points at an object whose dereference is in progress (an open
// container of the walk); a pointer through a `$ref` object's own members gives that raw value (not dereferenced);
// any other `$ref` (external, malformed, missing) stays as written.

import { isObjectLike, type JsonPath, type Segment } from "@aspec/lint-core"
import { pointerLocation, referenceLoops } from "./locate.ts"
import { isRefNode, localTokens, step } from "./pointer.ts"
import { StemGraph } from "./stem.ts"

export { isRefNode, localTokens } from "./pointer.ts"
export { pointerLocation, referenceLoops } from "./locate.ts"

/** A `$ref` site of the walked data: where it is written and its `$ref`. */
export interface RefSite {
  readonly location: readonly string[]
  readonly ref: string
}

/** Where a followed position continues at a `$ref` object. */
export interface Followed {
  readonly value: unknown
  /** Where the value is written. */
  readonly written: JsonPath
  /** The value is raw data of the resolved tree (a pointer through a `$ref` object, a `$ref` kept on a cycle): nothing below it is followed. */
  readonly raw: boolean
  /**
   * The `$ref` objects resolved to reach the value (the site first): while the target's subtree is walked they are being
   * resolved, and a `$ref` below that leads back to one of them stays as written.
   */
  readonly chain: readonly object[]
}

const NO_CHAIN: readonly object[] = []

type RefObject = { readonly $ref: string }

/** Where a `$ref` object leads: its value, another `$ref` object to resolve (where it is written), or nowhere. */
type Resolution = Followed | { readonly ref: RefObject; readonly location: readonly string[] } | undefined

/** True when `prefix` is a non-empty prefix of `tokens` (or equal). */
const isPrefix = (prefix: readonly string[], tokens: readonly Segment[]): boolean =>
  prefix.length > 0 && prefix.length <= tokens.length && prefix.every((token, i) => token === String(tokens[i]))

/** Every `$ref` site of a document, as api-ref-bundler's graph crawl finds them (each object once, first path). */
export const scanSites = (root: unknown): RefSite[] => {
  const sites: RefSite[] = []
  const seen = new Set<object>()
  const stack: { readonly value: unknown; readonly path: readonly string[] }[] = [{ value: root, path: [] }]
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { value, path } = item
    if (!isObjectLike(value) || seen.has(value)) continue
    seen.add(value)
    if (isRefNode(value)) sites.push({ location: path, ref: value.$ref })
    const keys = Array.isArray(value) ? value.map((_, i) => String(i)) : Object.keys(value)
    for (const key of keys.toReversed()) stack.push({ value: Reflect.get(value, key), path: [...path, key] })
  }
  return sites
}

const sitesCache = new WeakMap<object, readonly RefSite[]>()

/**
 * The `$ref` sites of a document, once per document object (the walk's stem graph and the resolved tree share them):
 * the host's (the reference graph's, found while bundling), else a scan.
 */
export const documentSites = (root: unknown, host?: () => Iterable<RefSite>): readonly RefSite[] => {
  if (!isObjectLike(root)) return []
  let sites = sitesCache.get(root)
  if (sites === undefined) sitesCache.set(root, (sites = host === undefined ? scanSites(root) : [...host()]))
  return sites
}

const dirtyCache = new WeakMap<object, ReadonlySet<object>>()

/**
 * The objects of a document on the way to a `$ref` site (the root, the containers above every site, the sites): the
 * dereference copies these and shares every other object with the document as it is.
 */
export const dirtyObjects = (root: unknown, host?: () => Iterable<RefSite>): ReadonlySet<object> => {
  if (!isObjectLike(root)) return new Set()
  let dirty = dirtyCache.get(root)
  if (dirty !== undefined) return dirty
  const found = new Set<object>([root])
  for (const { location } of documentSites(root, host)) {
    let node: unknown = root
    for (const token of location) {
      node = step(node, token).value
      // a site's location leads through objects to the `$ref` object
      /* v8 ignore next */
      if (isObjectLike(node)) found.add(node)
    }
  }
  dirtyCache.set(root, (dirty = found))
  return dirty
}

/** What decides a reference: the document, its `$ref` sites, and the objects whose dereference is in progress. */
export interface ReferenceHost {
  readonly root: unknown
  /** The document's `$ref` sites (for the stem graph); default: a scan of `root`. */
  readonly sites?: () => Iterable<RefSite>
  /** True when the object is an open container of the walk (its dereference is in progress). */
  active(value: object): boolean
  /** True when the `$ref` object is on the chain of a followed target the walk is in (its resolution is in progress). */
  resolving?(node: object): boolean
}

/** The references of one walked document: each site's decision, computed on first need. */
export class References {
  readonly #host: ReferenceHost
  #stem: StemGraph | undefined = undefined
  /** `$ref` objects being resolved (a chain of references): a repeat is a pure reference loop. */
  readonly #resolving = new Set<object>()
  readonly #decided = new WeakMap<object, Followed | null>()
  #targets: ReadonlySet<object> | undefined = undefined

  constructor(host: ReferenceHost) {
    this.#host = host
  }

  /**
   * True for an object a local `$ref` of the document points at directly (not through a `$ref` object's members, not
   * at an ancestor of the site): an object the followed walk may visit as a target. Listed once, on the first question.
   */
  isTarget(value: object): boolean {
    this.#targets ??= this.#targetSet()
    return this.#targets.has(value)
  }

  #targetSet(): ReadonlySet<object> {
    const targets = new Set<object>()
    for (const site of documentSites(this.#host.root, this.#host.sites)) {
      const tokens = localTokens(site.ref)
      if (tokens === undefined || tokens.length === 0 || isPrefix(tokens, site.location)) continue
      const raw = this.#rawAt(tokens)
      if (raw !== undefined && !raw.crossed && isObjectLike(raw.value) && !isRefNode(raw.value)) targets.add(raw.value)
    }
    return targets
  }

  /**
   * Where a followed position goes at a `$ref` object written at `location`: the target (with where it is written),
   * or null when the dereference keeps the `$ref` object as written there. Decided once per `$ref` object.
   */
  follow(node: { readonly $ref: string }, location: readonly Segment[]): Followed | null {
    let decided = this.#decided.get(node)
    if (decided === undefined) {
      const tokens = location.map(String)
      const resolved = this.#resolve(node, tokens)
      decided = resolved.value === node ? null : resolved
      this.#decided.set(node, decided)
    }
    return decided
  }

  #stemGraph(): StemGraph {
    if (this.#stem !== undefined) return this.#stem
    const stem = new StemGraph()
    for (const site of documentSites(this.#host.root, this.#host.sites)) {
      const tokens = localTokens(site.ref)
      if (tokens !== undefined && tokens.length > 0 && !isPrefix(tokens, site.location))
        stem.addSite(site.location, tokens)
    }
    this.#stem = stem
    return stem
  }

  /**
   * `resolveRef`: the value the dereference puts in place of the `$ref` object at `location`. A target that is itself a
   * `$ref` object is resolved in turn, in a loop (no recursion: a chain of any length cannot overflow the stack).
   */
  #resolve(first: RefObject, firstLocation: readonly string[]): Followed {
    const added: object[] = []
    try {
      let node = first
      let location = firstLocation
      for (;;) {
        const kept: Followed = { value: node, written: location, raw: true, chain: NO_CHAIN }
        // a chain of references back into itself (the graph's `cycle-without-content`): the site stays as written
        if (this.#inResolution(node) || this.#loops(node)) return kept
        this.#resolving.add(node)
        added.push(node)
        const next = this.#resolveLocal(node, location)
        if (next === undefined) return kept
        if (!("ref" in next)) return next
        node = next.ref
        location = next.location
      }
    } finally {
      for (const node of added) this.#resolving.delete(node)
    }
  }

  readonly #loopCache = new WeakMap<object, boolean>()

  /** `referenceLoops`, once per `$ref` object (a chain's every member asks again). */
  #loops(node: { readonly $ref: string }): boolean {
    let loops = this.#loopCache.get(node)
    if (loops === undefined) this.#loopCache.set(node, (loops = referenceLoops(this.#host.root, node)))
    return loops
  }

  #inResolution(node: object): boolean {
    return this.#resolving.has(node) || this.#host.resolving?.(node) === true
  }

  #resolveLocal(node: RefObject, location: readonly string[]): Resolution {
    const tokens = localTokens(node.$ref)
    if (tokens === undefined || tokens.length === 0 || isPrefix(tokens, location)) return undefined
    if (this.#stemGraph().isCircular(location, tokens) || this.#isActive(tokens)) return undefined
    const raw = this.#rawAt(tokens)
    if (raw === undefined) return this.#throughReferences(tokens)
    return this.#atPointer(tokens, raw)
  }

  /** `atPointer`: the raw value at a pointer, dereferenced unless the pointer crossed a `$ref` object. */
  #atPointer(tokens: readonly string[], raw: { readonly value: unknown; readonly crossed: boolean }): Resolution {
    if (raw.crossed || !isRefNode(raw.value))
      return {
        value: raw.value,
        written: tokens,
        raw: raw.crossed,
        chain: raw.crossed ? NO_CHAIN : [...this.#resolving],
      }
    return { ref: raw.value, location: tokens }
  }

  #isActive(tokens: readonly string[]): boolean {
    const raw = this.#rawAt(tokens)
    return raw !== undefined && isObjectLike(raw.value) && this.#host.active(raw.value)
  }

  /** `rawAt`: the value at a pointer of the raw document, and whether the walk passed a `$ref` object. */
  #rawAt(tokens: readonly string[]): { readonly value: unknown; readonly crossed: boolean } | undefined {
    let value = this.#host.root
    let crossed = false
    for (const token of tokens) {
      if (isRefNode(value)) crossed = true
      const next = step(value, token)
      if (!next.found) return undefined
      value = next.value
    }
    return { value, crossed }
  }

  /**
   * A pointer that leaves the raw document through a `$ref` object (the graph's resolution, `resolveRef` with
   * intermediate references followed): the target where the graph finds it, dereferenced at that location.
   */
  #throughReferences(tokens: readonly string[]): Resolution {
    const location = pointerLocation(this.#host.root, tokens)
    if (location === undefined) return undefined
    const raw = this.#rawAt(location)
    /* v8 ignore next -- the location was reached from the root by the same steps */
    return raw === undefined ? undefined : this.#atPointer(location, raw)
  }
}
