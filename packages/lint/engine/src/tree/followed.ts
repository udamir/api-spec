// Followed path rules (design chapter 16 §16.5.4): where a `follow: "resolved"` position goes at a `$ref` object of
// the walked data. Spectral's resolved tree is api-ref-bundler's cut-mode dereference (resolver `resolve.ts`, D-09), so
// the decisions are that dereference's (`emit-cut.ts` of api-ref-bundler 1.1.0, MIT), taken on the bundle without
// building the tree: a local `$ref` is replaced by its target (siblings ignored) unless it points at an ancestor of
// its location, lies on a cycle of the stem graph or points at an object whose dereference is in progress (an open
// container of the walk); a pointer through a `$ref` object's own members gives that raw value (not dereferenced);
// any other `$ref` (external, malformed, missing) stays as written.

import { hasOwn, isObjectLike, itemAt, type JsonPath, type Segment } from "@aspec/lint-core"
import { StemGraph } from "./stem.ts"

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

const ARRAY_INDEX = /^(?:0|[1-9]\d*)$/
const NO_CHAIN: readonly object[] = []
const INVALID_ESCAPE = /~(?![01])/
const UNSAFE = new Set(["__proto__", "constructor", "prototype"])

/** A `$ref` object (api-ref-bundler's `isRefNode`): an object, not an array, with an own string `$ref`. */
export const isRefNode = (value: unknown): value is { readonly $ref: string } =>
  isObjectLike(value) &&
  !Array.isArray(value) &&
  hasOwn(value, "$ref") &&
  typeof Reflect.get(value, "$ref") === "string"

const tokenCache = new Map<string, readonly string[] | null>()

/** api-ref-bundler's `parseTokens` of a local `$ref` (`#` and a JSON pointer); undefined for any other `$ref`. */
export const localTokens = (ref: string): readonly string[] | undefined => {
  let tokens = tokenCache.get(ref)
  if (tokens === undefined) {
    // bounded: a document's distinct `$ref`s are few; start over past this size
    if (tokenCache.size > 4096) tokenCache.clear()
    tokenCache.set(ref, (tokens = parseLocal(ref) ?? null))
  }
  return tokens ?? undefined
}

const parseLocal = (ref: string): string[] | undefined => {
  if (!ref.startsWith("#")) return undefined
  const pointer = ref.slice(1)
  if (pointer === "") return []
  if (!pointer.startsWith("/")) return undefined
  const tokens: string[] = []
  for (const raw of pointer.slice(1).split("/")) {
    const token = decoded(raw)
    if (token === undefined) return undefined
    tokens.push(token)
  }
  return tokens
}

const decoded = (raw: string): string | undefined => {
  let token = raw
  if (token.includes("%"))
    try {
      token = decodeURIComponent(token)
    } catch {
      return undefined
    }
  if (!token.includes("~")) return token
  return INVALID_ESCAPE.test(token) ? undefined : token.replaceAll("~1", "/").replaceAll("~0", "~")
}

/** api-ref-bundler's `walkTokens` for one token: array indexes, own members other than unsafe keys. */
const step = (node: unknown, token: string): { readonly found: boolean; readonly value: unknown } => {
  if (Array.isArray(node))
    return ARRAY_INDEX.test(token) && Number(token) < node.length
      ? { found: true, value: node[Number(token)] }
      : NOT_FOUND
  if (isObjectLike(node) && !UNSAFE.has(token) && hasOwn(node, token))
    return { found: true, value: Reflect.get(node, token) }
  return NOT_FOUND
}

const NOT_FOUND = { found: false, value: undefined } as const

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

  constructor(host: ReferenceHost) {
    this.#host = host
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

  /** `resolveRef`: the value the dereference puts in place of the `$ref` object at `location`. */
  #resolve(node: { readonly $ref: string }, location: readonly string[]): Followed {
    const kept: Followed = { value: node, written: location, raw: true, chain: NO_CHAIN }
    // a chain of references back into itself (the graph's `cycle-without-content`): the site stays as written
    if (this.#inResolution(node) || this.#loops(node)) return kept
    this.#resolving.add(node)
    try {
      return this.#resolveLocal(node, location) ?? kept
    } finally {
      this.#resolving.delete(node)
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

  #resolveLocal(node: { readonly $ref: string }, location: readonly string[]): Followed | undefined {
    const tokens = localTokens(node.$ref)
    if (tokens === undefined || tokens.length === 0 || isPrefix(tokens, location)) return undefined
    if (this.#stemGraph().isCircular(location, tokens) || this.#isActive(tokens)) return undefined
    const raw = this.#rawAt(tokens)
    if (raw === undefined) return this.#throughReferences(tokens)
    return this.#atPointer(tokens, raw)
  }

  /** `atPointer`: the raw value at a pointer, dereferenced unless the pointer crossed a `$ref` object. */
  #atPointer(tokens: readonly string[], raw: { readonly value: unknown; readonly crossed: boolean }): Followed {
    if (raw.crossed || !isRefNode(raw.value))
      return {
        value: raw.value,
        written: tokens,
        raw: raw.crossed,
        chain: raw.crossed ? NO_CHAIN : [...this.#resolving],
      }
    return this.#resolve(raw.value, tokens)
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
  #throughReferences(tokens: readonly string[]): Followed | undefined {
    const location = pointerLocation(this.#host.root, tokens)
    if (location === undefined) return undefined
    const raw = this.#rawAt(location)
    /* v8 ignore next -- the location was reached from the root by the same steps */
    return raw === undefined ? undefined : this.#atPointer(location, raw)
  }
}

/** A walk along a pointer: the value reached, where it is written, the next token's index. */
interface Cursor {
  value: unknown
  location: string[]
  i: number
}

const advance = (at: Cursor, value: unknown, token: string): void => {
  at.value = value
  at.location = [...at.location, token]
  at.i++
}

const CYCLE: unique symbol = Symbol("cycle")

type Located = string[] | typeof CYCLE | undefined

/** The location a pointer reaches when every `$ref` object on the way is followed (the graph's `resolveRef`). */
const locate = (root: unknown, tokens: readonly string[], guard: Set<string>): Located => {
  const at: Cursor = { value: root, location: [], i: 0 }
  for (;;) {
    const token = at.i < tokens.length ? itemAt(tokens, at.i) : undefined
    const value = at.value
    if (isRefNode(value) && (token !== undefined || !hasSiblings(value))) {
      const result = throughRef(root, at, value, { token, guard })
      if (result !== true) return result
      continue
    }
    if (token === undefined) return at.location
    const next = step(value, token)
    if (!next.found) return undefined
    advance(at, next.value, token)
  }
}

/**
 * The location a local pointer reaches in the raw document when every `$ref` object on the way (and at the end,
 * unless it has members besides `$ref`) is followed: the reference graph's resolution (api-ref-bundler's
 * `resolveRef`). Undefined where it misses or loops.
 */
export const pointerLocation = (root: unknown, tokens: readonly string[]): string[] | undefined => {
  const found = locate(root, tokens, new Set())
  return found === CYCLE ? undefined : found
}

/** True when the chain of references from a `$ref` object loops back without reaching content (the graph's error). */
export const referenceLoops = (root: unknown, node: { readonly $ref: string }): boolean =>
  innerLocation(root, node, new Set()) === CYCLE

/** One `$ref` object on a pointer's way: its target (or its sibling member); else why the graph fails. */
const throughRef = (
  root: unknown,
  at: Cursor,
  node: { readonly $ref: string },
  next: { readonly token: string | undefined; readonly guard: Set<string> },
): true | typeof CYCLE | undefined => {
  const { token, guard } = next
  const inner = innerLocation(root, node, guard)
  if (inner === undefined) return undefined
  // through a sibling member: the only content a token can address where the `$ref` loops back, else merged
  if (token !== undefined && (inner === CYCLE || hasSiblings(node)) && hasOwn(node, token)) {
    advance(at, Reflect.get(node, token), token)
    return true
  }
  if (inner === CYCLE) return CYCLE
  at.value = inner.value
  at.location = inner.location
  return true
}

const hasSiblings = (value: object): boolean => Object.keys(value).some((key) => key !== "$ref")

/** The target of a `$ref` object as the graph resolves it (a chain followed); CYCLE on a loop, undefined on a miss. */
const innerLocation = (
  root: unknown,
  node: { readonly $ref: string },
  guard: Set<string>,
): { readonly value: unknown; readonly location: string[] } | typeof CYCLE | undefined => {
  if (guard.has(node.$ref)) return CYCLE
  const tokens = localTokens(node.$ref)
  if (tokens === undefined) return undefined
  guard.add(node.$ref)
  const location = locate(root, tokens, guard)
  guard.delete(node.$ref)
  if (location === undefined || location === CYCLE) return location
  let value = root
  for (const token of location) value = step(value, token).value
  return { value, location }
}
