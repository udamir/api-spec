// The resolved tree of a bundle, built on first need for the rules that read values whole (`needs: "resolved"`, and
// `NativeRuleContext.resolvedValues`): one output object per object of the bundle, shared by every reference to it,
// objects above no `$ref` site shared with the bundle as they are, a local `$ref` replaced by its target unless it lies
// on a cycle (then kept as written). The decisions are the followed walk's (`tree/followed.ts`). The members the bundle
// hoisted into the entry from other files are removed again, so the tree has the entry's own structure. Iterative, so
// document depth cannot overflow the stack. A path of the tree maps to the bundle path where the value is written
// (`resolved-origin.ts`), which the result pipeline maps to its file.

import { isObject, isObjectLike, setOwn, type JsonPath, type ResolvedValues } from "../core/index.ts"
import { originPath, type Target } from "./resolved-origin.ts"
import { documentSites, isRefNode, References, scanSites, type RefSite } from "./tree/followed.ts"

/** The reference graph's `$ref` sites of a bundle of one file, found while bundling; undefined for other bundles. */
export type HostSites = () => readonly RefSite[] | undefined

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

class Emitter {
  readonly root: object
  readonly dirty: Set<object>
  readonly references: References
  readonly memo = new Map<object, Holder>()
  readonly active = new Set<object>()
  /** The `$ref` objects the tree replaced, with where their value comes from (for the path mapping). */
  readonly targets = new Map<object, Target>()
  readonly frames: Frame[] = []

  constructor(root: object, host: HostSites | undefined) {
    this.root = root
    // the sites once per document (the stem graph of the references reads them from there too): the reference
    // graph's when it has them, else a scan
    const sites = documentSites(root, () => host?.() ?? scanSites(root))
    this.dirty = dirtyOf(root, sites)
    this.references = new References({ root, active: (value) => this.active.has(value) })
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

  /** A `$ref` object: its target's output, its target as written (a pointer through a `$ref`'s members), or itself. */
  reference(node: { readonly $ref: string }, loc: Loc): unknown {
    const followed = this.references.follow(node, tokensOf(loc))
    if (followed === null) return node
    const tokens = followed.written.map(String)
    this.targets.set(node, { tokens, node: followed.value, raw: followed.raw })
    return followed.raw ? followed.value : this.build(followed.value, locAt(tokens))
  }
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
 * The resolved tree of a bundle (`root`) whose entry as written is `entry` (the bundle itself for a single file),
 * built on the first call for the bundle, and the map of its paths to the bundle. `sites`: the reference graph's `$ref`
 * sites, which spare a scan of the bundle.
 */
export const resolvedValues = (root: unknown, entry: unknown, sites?: HostSites): ResolvedValues => {
  if (!isObjectLike(root)) return { tree: root, bundlePath: (path: JsonPath) => [...path] }
  let resolved = cache.get(root)
  if (resolved === undefined) {
    const emitter = new Emitter(root, sites)
    const built = emitter.run()
    // a bundle of one file is the entry itself: nothing was hoisted
    const tree = root === entry ? built : withoutHoisted(built, entry)
    const input = { root, targets: emitter.targets }
    resolved = { tree, bundlePath: (path) => originPath(input, path) }
    cache.set(root, resolved)
  }
  return resolved
}
