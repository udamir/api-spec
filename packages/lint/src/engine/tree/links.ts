// The links of the followed walk's reference chains (design chapter 16 §16.5.4): what a `$ref` object of the walked
// data leads to whatever the walk's state, as api-ref-bundler 1.1.0's cut-mode dereference decides it (`emit-cut.ts`,
// MIT): kept as written (not local, at an ancestor of its location, on a loop of references, on a cycle of the stem
// graph, missing), or the next `$ref` object of a chain, or the target. Each link is computed once per `$ref` object,
// and so is the outcome of the chain from it while no reference of the walk is in progress (its clean outcome), shared
// by every chain that ends alike: a chain of n references costs O(n) over all its members, not O(n²).

import { isObjectLike, type JsonPath } from "../../core/index.ts"
import { pointerLocation, referenceLoops } from "./locate.ts"
import { isRefNode, localTokens, step } from "./pointer.ts"
import type { StemGraph } from "./stem.ts"

/** The `$ref` objects resolved to reach a target, the site first: chains that end alike share their rest. */
export interface Chain {
  readonly node: object
  readonly rest: Chain | null
}

/** Where a followed position continues at a `$ref` object. */
export interface Followed {
  readonly value: unknown
  /** Where the value is written. */
  readonly written: JsonPath
  /** The value is raw data of the resolved tree (a pointer through a `$ref` object, a `$ref` kept on a cycle): nothing below it is followed. */
  readonly raw: boolean
  /**
   * The `$ref` objects resolved to reach the value (the site first; null for raw data): while the target's subtree is
   * walked they are being resolved, and a `$ref` below that leads back to one of them stays as written.
   */
  readonly chain: Chain | null
}

export type RefObject = { readonly $ref: string }

/** The next `$ref` object of a chain, where it is written. */
interface Step {
  readonly ref: RefObject
  readonly location: readonly string[]
}

/** What a `$ref` object leads to, whatever the walk's state. */
export interface Link {
  readonly node: RefObject
  /** Where it is written (for a `$ref` object inside a chain: the pointer that reached it). */
  readonly location: readonly string[]
  /** The object its pointer reaches: while that object is an open container of the walk, the `$ref` stays as written. */
  readonly probe: object | undefined
  /** The next `$ref` object of the chain, or the target; undefined when the `$ref` stays as written whatever happens. */
  readonly next: Step | Followed | undefined
  /** The outcome of the chain from this link while no reference is in progress (filled on first need). */
  clean: Followed | undefined
}

/** The `$ref` object kept as written where the chain reached it. */
export const keptAt = (link: Link): Followed => ({ value: link.node, written: link.location, raw: true, chain: null })

/** True when `prefix` is a non-empty prefix of `tokens` (or equal). */
export const isPrefix = (prefix: readonly string[], tokens: readonly unknown[]): boolean =>
  prefix.length > 0 && prefix.length <= tokens.length && prefix.every((token, i) => token === String(tokens[i]))

const sameTokens = (a: readonly string[], b: readonly string[]): boolean =>
  a === b || (a.length === b.length && a.every((token, i) => token === b[i]))

/** The outcome of a link's chain from the outcome of the rest: the link joins the chain of a target it resolves. */
const prepend = (link: Link, rest: Followed): Followed =>
  rest.chain === null
    ? rest
    : { value: rest.value, written: rest.written, raw: rest.raw, chain: { node: link.node, rest: rest.chain } }

/** The links of one document. */
export class Links {
  readonly #root: unknown
  readonly #stem: () => StemGraph
  readonly #probe: (value: object) => void
  readonly #links = new Map<object, Link>()

  /** `stem`: the document's stem graph; `probe`: told of every object some link's pointer reaches. */
  constructor(root: unknown, stem: () => StemGraph, probe: (value: object) => void) {
    this.#root = root
    this.#stem = stem
    this.#probe = probe
  }

  /** The link of a `$ref` object written at `location` (once per object; another location is computed afresh). */
  link(node: RefObject, location: readonly string[]): Link {
    const known = this.#links.get(node)
    if (known !== undefined && sameTokens(known.location, location)) return known
    const link = this.#make(node, location)
    if (known === undefined) this.#links.set(node, link)
    return link
  }

  /**
   * The outcome of the chain from a `$ref` object while no reference is in progress: its links followed to the first
   * kept one or the target. Kept per link on the way, except on a chain that meets a link again (a loop the graph
   * did not see), whose outcome depends on where it starts.
   */
  clean(first: RefObject, location: readonly string[]): Followed {
    const path: Link[] = []
    const seen = new Set<object>()
    let link = this.link(first, location)
    let tail: Followed | undefined = link.clean
    while (tail === undefined) {
      if (seen.has(link.node)) return keptAt(link)
      seen.add(link.node)
      path.push(link)
      const next = link.next
      if (next === undefined) tail = keptAt(link)
      else if (!("ref" in next)) tail = next.raw ? next : { ...next, chain: { node: link.node, rest: null } }
      else {
        link = this.link(next.ref, next.location)
        tail = link.clean
        continue
      }
      // the last link's own outcome; the links before it prepend themselves
      link.clean = tail
      path.pop()
    }
    for (let i = path.length - 1; i >= 0; i--) {
      const before = path[i]
      /* v8 ignore next -- the index is within the path */
      if (before === undefined) break
      tail = prepend(before, tail)
      before.clean = tail
    }
    return tail
  }

  /** `rawAt`: the value at a pointer of the raw document, and whether the walk passed a `$ref` object. */
  rawAt(tokens: readonly string[]): { readonly value: unknown; readonly crossed: boolean } | undefined {
    let value = this.#root
    let crossed = false
    for (const token of tokens) {
      if (isRefNode(value)) crossed = true
      const next = step(value, token)
      if (!next.found) return undefined
      value = next.value
    }
    return { value, crossed }
  }

  #make(node: RefObject, location: readonly string[]): Link {
    const link: Link = { node, location, probe: undefined, next: undefined, clean: undefined }
    // a chain of references back into itself (the graph's `cycle-without-content`): the site stays as written
    if (referenceLoops(this.#root, node)) return link
    const tokens = localTokens(node.$ref)
    if (tokens === undefined || tokens.length === 0 || isPrefix(tokens, location)) return link
    if (this.#stem().isCircular(location, tokens)) return link
    const raw = this.rawAt(tokens)
    if (raw === undefined) return { ...link, next: this.#throughReferences(tokens) }
    const probe = isObjectLike(raw.value) ? raw.value : undefined
    if (probe !== undefined) this.#probe(probe)
    return { ...link, probe, next: atPointer(tokens, raw) }
  }

  /**
   * A pointer that leaves the raw document through a `$ref` object (the graph's resolution, `resolveRef` with
   * intermediate references followed): the target where the graph finds it, dereferenced at that location.
   */
  #throughReferences(tokens: readonly string[]): Step | Followed | undefined {
    const location = pointerLocation(this.#root, tokens)
    if (location === undefined) return undefined
    const raw = this.rawAt(location)
    /* v8 ignore next -- the location was reached from the root by the same steps */
    return raw === undefined ? undefined : atPointer(location, raw)
  }
}

/** `atPointer`: the raw value at a pointer, dereferenced unless the pointer crossed a `$ref` object. */
const atPointer = (
  tokens: readonly string[],
  raw: { readonly value: unknown; readonly crossed: boolean },
): Step | Followed => {
  if (raw.crossed || !isRefNode(raw.value)) return { value: raw.value, written: tokens, raw: raw.crossed, chain: null }
  return { ref: raw.value, location: tokens }
}
