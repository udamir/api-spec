// Values by need (design chapter 16 §16.5.4 item 7, stage T3): Spectral's resolved tree of a bundle, materialized on
// first need for the rules that read a value whole (the native ports of the document-schema checks validate the
// resolved document; deep-reading Spectral functions on the tree route can read it too), instead of the resolver's
// dereference. The decisions are the followed walk's (`tree/followed.ts`, api-ref-bundler 1.1's cut-mode emit): one
// output object per object of the bundle, shared by every reference to it, objects above no `$ref` site shared with
// the bundle as they are, a local `$ref` replaced by its target unless the dereference keeps it as written. The members
// the bundle hoisted into the entry from other files are removed again (the resolver's `withoutHoisted`). Iterative, so
// document depth cannot overflow the stack. A path of the tree maps to the bundle path where the value is written
// (`resolved-origin.ts`), which the result pipeline maps to the origin Spectral's mapping gives the resolved path.

import { isObject, isObjectLike, setOwn, type JsonPath, type ResolvedValues } from "@aspec/lint-core"
import { originPath, rawTarget, targetOf } from "./resolved-origin.ts"
import { isRefNode, localTokens, References, scanSites, type Followed } from "./tree/followed.ts"

type Holder = Record<string, unknown> | unknown[]

/** A location below the root as a chain of keys (paths are built only at `$ref` sites). */
interface Loc {
  readonly parent: Loc | null
  readonly key: string
}

const ROOT: Loc = { parent: null, key: "" }

const tokensOf = (loc: Loc): string[] => {
  const out: string[] = []
  for (let at = loc; at.parent !== null; at = at.parent) out.push(at.key)
  return out.toReversed()
}

const locAt = (tokens: readonly string[]): Loc => {
  let loc = ROOT
  for (const key of tokens) loc = { parent: loc, key }
  return loc
}

/** An object being built: its members are emitted in order. */
interface Frame {
  readonly node: object
  readonly out: Holder
  /** The members' keys (null: an array's indexes below `length`). */
  readonly keys: readonly string[] | null
  readonly length: number
  readonly location: Loc
  next: number
}

/** The objects above a `$ref` site (and the sites): the others are shared with the bundle as they are. */
const dirtyOf = (root: object, sites: readonly { readonly location: readonly string[] }[]): Set<object> => {
  const dirty = new Set<object>([root])
  for (const { location } of sites) {
    let node: unknown = root
    for (const token of location) {
      node = Reflect.get(Object(node), token)
      /* v8 ignore next -- a site's location leads through objects to the `$ref` object */
      if (!isObjectLike(node)) break
      dirty.add(node)
    }
  }
  return dirty
}

/** The reference's chain of `$ref` objects comes back to one of them without reaching a value. */
const loops = (root: unknown, node: { readonly $ref: string }): boolean => {
  const seen = new Set<object>()
  for (let current: unknown = node; isRefNode(current);) {
    if (seen.has(current)) return true
    seen.add(current)
    const target = rawTarget(root, current.$ref)
    if (target === undefined) return false
    current = target.value
  }
  return false
}

class Emitter {
  readonly root: object
  readonly dirty: Set<object>
  readonly references: References
  readonly memo = new Map<object, Holder>()
  readonly active = new Set<object>()
  /** The `$ref` objects kept as written on a cycle (the resolver's `cut`): Spectral's mapping does not follow them. */
  readonly cut = new Set<object>()
  readonly frames: Frame[] = []

  constructor(root: object) {
    this.root = root
    const sites = scanSites(root)
    this.dirty = dirtyOf(root, sites)
    this.references = new References({ root, sites: () => sites, active: (value) => this.active.has(value) })
  }

  run(): unknown {
    const tree = this.build(this.root, ROOT)
    for (let frame = this.frames.at(-1); frame !== undefined; frame = this.frames.at(-1)) this.advance(frame)
    return tree
  }

  /** The next member of the frame on top, or its end. */
  advance(frame: Frame): void {
    const index = frame.next++
    const key = frame.keys === null ? (index < frame.length ? String(index) : undefined) : frame.keys[index]
    if (key === undefined) {
      this.frames.pop()
      this.active.delete(frame.node)
      return
    }
    const child: unknown = Reflect.get(frame.node, key)
    // an object above no `$ref` site (and a primitive) is its own output
    const value =
      isObjectLike(child) && this.dirty.has(child) ? this.build(child, { parent: frame.location, key }) : child
    if (Array.isArray(frame.out)) frame.out[Number(key)] = value
    else setOwn(frame.out, key, value)
  }

  /** The output of a node: itself, its shared output, a reference's resolution, or a new output (a frame). */
  build(node: unknown, location: Loc): unknown {
    if (!isObjectLike(node)) return node
    if (isRefNode(node)) return this.reference(node, location)
    if (!this.dirty.has(node)) return node
    const hit = this.memo.get(node)
    if (hit !== undefined) return hit
    const out: Holder = Array.isArray(node) ? [] : {}
    this.memo.set(node, out)
    this.active.add(node)
    const keys = Array.isArray(node) ? null : Object.keys(node)
    this.frames.push({ node, out, keys, length: Array.isArray(node) ? node.length : 0, location, next: 0 })
    return out
  }

  /** A `$ref` object: its target's output, or the object as written (kept, or a pointer through a `$ref`'s members). */
  reference(node: { readonly $ref: string }, loc: Loc): unknown {
    // a chain of references that loops without content keeps its first `$ref` as written (the graph's error)
    if (loops(this.root, node)) return node
    const followed = this.references.follow(node, tokensOf(loc))
    if (followed === null) {
      this.keep(node)
      return node
    }
    if (followed.raw) {
      this.keepInner(node, followed)
      return followed.value
    }
    return this.build(followed.value, locAt(followed.written.map(String)))
  }

  /** A `$ref` object kept on a cycle (a target that exists, not a loop of references) is cut. */
  keep(node: { readonly $ref: string }): void {
    if (localTokens(node.$ref) !== undefined && targetOf(this.root, node.$ref) !== undefined) this.cut.add(node)
  }

  /**
   * A raw value in a `$ref`'s place: a pointer through a `$ref` object's members, or a chain of references whose inner
   * `$ref` the dereference kept there (on a cycle: that one is cut).
   */
  keepInner(node: object, followed: Followed): void {
    const inner = followed.value
    if (inner === node || !isRefNode(inner) || crossed(this.root, followed.written) || loops(this.root, inner)) return
    this.keep(inner)
  }
}

/** The pointer passes through a `$ref` object before its end. */
const crossed = (root: unknown, path: JsonPath): boolean => {
  let node = root
  for (const segment of path) {
    if (isRefNode(node)) return true
    node = Reflect.get(Object(node), segment)
  }
  return false
}

/** The tree without the members of the entry's structure the entry lacks (hoisted), copying the containers on the way. */
const withoutHoisted = (tree: unknown, entry: unknown): unknown => {
  if (!isObject(tree) || !isObject(entry) || isRefNode(entry)) return tree
  let copy: Record<string, unknown> | undefined
  for (const key of Object.keys(tree)) {
    const pruned = Object.hasOwn(entry, key) ? withoutHoisted(tree[key], entry[key]) : undefined
    if (pruned === tree[key]) continue
    copy ??= { ...tree }
    if (pruned === undefined) Reflect.deleteProperty(copy, key)
    else setOwn(copy, key, pruned)
  }
  return copy ?? tree
}

const cache = new WeakMap<object, ResolvedValues>()

/**
 * Spectral's resolved tree of a bundle (`root`) whose entry as written is `entry` (the bundle itself for a single
 * file), built on the first call for the bundle, and the map of its paths to the bundle.
 */
export const resolvedValues = (root: unknown, entry: unknown): ResolvedValues => {
  if (!isObjectLike(root)) return { tree: root, bundlePath: (path: JsonPath) => [...path] }
  let resolved = cache.get(root)
  if (resolved === undefined) {
    const emitter = new Emitter(root)
    const built = emitter.run()
    // a bundle of one file is the entry itself: nothing was hoisted
    const tree = root === entry ? built : withoutHoisted(built, entry)
    const input = { root, entry, tree, cut: emitter.cut }
    resolved = { tree, bundlePath: (path) => originPath(input, path) }
    cache.set(root, resolved)
  }
  return resolved
}
