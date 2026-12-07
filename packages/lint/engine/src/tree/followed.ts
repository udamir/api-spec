// Followed path rules (design chapter 16 §16.5.4): where a `follow: "resolved"` position goes at a `$ref` object of
// the walked data. Spectral's resolved tree is api-ref-bundler's cut-mode dereference (resolver `resolve.ts`, D-09), so
// the decisions are that dereference's (`emit-cut.ts` of api-ref-bundler 1.1.0, MIT), taken on the bundle without
// building the tree: a local `$ref` is replaced by its target (siblings ignored) unless it points at an ancestor of
// its location, lies on a cycle of the stem graph or points at an object whose dereference is in progress (an open
// container of the walk); a pointer through a `$ref` object's own members gives that raw value (not dereferenced);
// any other `$ref` (external, malformed, missing) stays as written.

import { isObjectLike, type Segment } from "@api-spec/lint-core"
import { isPrefix, keptAt, Links, type Followed, type Link, type RefObject } from "./links.ts"
import { isRefNode, localTokens, step } from "./pointer.ts"
import { StemGraph } from "./stem.ts"

export { isRefNode, localTokens } from "./pointer.ts"
export { pointerLocation, referenceLoops } from "./locate.ts"
export type { Chain, Followed } from "./links.ts"

/** A `$ref` site of the walked data: where it is written and its `$ref`. */
export interface RefSite {
  readonly location: readonly string[]
  readonly ref: string
}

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
  /** Told of every object a `$ref`'s pointer reaches (the only objects `active` is asked about). */
  probe?(value: object): void
  /** True when no such object is an open container and no followed target's chain is open: no decision depends on the walk. */
  calm?(): boolean
}

/** The references of one walked document: each site's decision, computed on first need. */
export class References {
  readonly #host: ReferenceHost
  readonly #links: Links
  #stem: StemGraph | undefined = undefined
  readonly #decided = new WeakMap<object, Followed | null>()
  #targets: ReadonlySet<object> | undefined = undefined

  constructor(host: ReferenceHost) {
    this.#host = host
    this.#links = new Links(
      host.root,
      () => this.#stemGraph(),
      (value) => host.probe?.(value),
    )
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
      const raw = this.#links.rawAt(tokens)
      if (raw !== undefined && !raw.crossed && isObjectLike(raw.value) && !isRefNode(raw.value)) targets.add(raw.value)
    }
    return targets
  }

  /**
   * Where a followed position goes at a `$ref` object written at `location`: the target (with where it is written),
   * or null when the dereference keeps the `$ref` object as written there. Decided once per `$ref` object.
   */
  follow(node: RefObject, location: readonly Segment[]): Followed | null {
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
   * `$ref` object is resolved in turn, in a loop (no recursion: a chain of any length cannot overflow the stack): the
   * chain's links are followed to the first one kept as written, which is the first one the walk's state keeps (a
   * `$ref` met again, on the chain of a target in progress, or whose pointer reaches an open container) or the first
   * one kept whatever the state. While nothing of the walk can keep a link, that is the chain's clean outcome.
   */
  #resolve(first: RefObject, location: readonly string[]): Followed {
    const links = this.#links
    const clean = links.clean(first, location)
    if (this.#host.calm?.() === true) return clean
    const seen = new Set<object>()
    for (let link = links.link(first, location); ;) {
      const next = link.next
      if (next === undefined || this.#keeps(link, seen)) return keptAt(link)
      if (!("ref" in next)) return clean
      seen.add(link.node)
      link = links.link(next.ref, next.location)
    }
  }

  /** The walk's state keeps a link: met again, on the chain of a target in progress, or reaching an open container. */
  #keeps(link: Link, seen: ReadonlySet<object>): boolean {
    const host = this.#host
    if (seen.has(link.node) || host.resolving?.(link.node) === true) return true
    return link.probe !== undefined && host.active(link.probe)
  }
}
