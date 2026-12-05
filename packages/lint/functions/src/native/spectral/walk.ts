// The objects of Spectral's resolved tree (`$..` expressions), found on the bundle: the entry's own structure (without
// what the bundle hoisted into it from other files), each local `$ref` replaced by its target (its other members
// dropped, as the dereference ignores them), each target walked once. Every object is listed with the bundle path it
// is written at, so a report there maps to the origin a resolved path through it maps to. Collected once per bundle.

import { getProp, isObjectLike, isPlainObject, itemAt, type JsonPath, type Segment } from "@aspec/lint-core"
import { resolve, type Place } from "./resolved.ts"

/** An object (or array) of the resolved tree and the bundle path it is written at. */
export interface Visited {
  readonly value: object
  /** Built on first read from the parent's (each listed object has its own). */
  readonly path: JsonPath
  /** False for the root. */
  readonly nested: boolean
}

/** A node at a bundle path of its own: the root, a reference's target. */
class Root implements Visited {
  readonly value: object
  /** The entry's object at the same place (filters hoisted members); undefined below a reference. */
  readonly entry: unknown
  readonly path: JsonPath

  constructor(value: object, entry: unknown, path: JsonPath) {
    this.value = value
    this.entry = entry
    this.path = path
  }

  get nested(): boolean {
    return this.path.length > 0
  }
}

/** A node below another: its path is built on first read. */
class Child implements Visited {
  readonly value: object
  readonly entry: unknown
  private readonly parent: Node
  private readonly key: Segment
  private cached: JsonPath | undefined

  constructor(value: object, entry: unknown, parent: Node, key: Segment) {
    this.value = value
    this.entry = entry
    this.parent = parent
    this.key = key
    this.cached = undefined
  }

  get path(): JsonPath {
    this.cached ??= [...this.parent.path, this.key]
    return this.cached
  }

  get nested(): boolean {
    return true
  }
}

type Node = Root | Child

const isRefObject = (value: unknown): boolean => isPlainObject(value) && typeof value["$ref"] === "string"

/** The entry's counterpart of a member (none below a `$ref` the bundle replaced by its content). */
const entryMember = (entry: unknown, key: Segment): unknown => {
  const value = getProp(entry, key)
  return isRefObject(value) ? undefined : value
}

/** True when a member of the bundle is one the entry has (not hoisted from another file). */
const written = (entry: unknown, key: Segment): boolean => !isObjectLike(entry) || Object.hasOwn(entry, key)

interface Walk {
  readonly root: unknown
  readonly entryRoot: unknown
  readonly out: Node[]
  readonly stack: (Node | null)[]
  /** The objects on the current path (a reference back to one is a cycle). */
  readonly onPath: Set<unknown>
  /** Every object walked so far. */
  readonly entered: Set<unknown>
  /** The targets of the references met, walked after the entry where it did not walk them itself. */
  readonly targets: Place[]
}

/** A member: a reference (its target walked later, unless the walk reaches it anyway), or an object to walk. */
const push = (walk: Walk, parent: Node, key: Segment, child: unknown): void => {
  if (isRefObject(child)) {
    const target = resolve(walk.root, child, [...parent.path, key])
    // a reference back to an object on the current path is kept as written (the dereference cuts cycles)
    if (target.value !== child && !walk.onPath.has(target.value)) {
      if (isObjectLike(target.value) && !walk.entered.has(target.value)) walk.targets.push(target)
      return
    }
  }
  if (isObjectLike(child) && !walk.onPath.has(child))
    walk.stack.push(new Child(child, entryMember(parent.entry, key), parent, key))
}

/** The entry's value at a bundle path, when the entry writes it (else the content came from another file). */
const entryAt = (entryRoot: unknown, path: JsonPath): unknown => {
  let value = entryRoot
  for (const segment of path) {
    value = entryMember(value, segment)
    if (value === undefined) return undefined
  }
  return value
}

const enter = (walk: Walk, node: Node): void => {
  walk.out.push(node)
  walk.onPath.add(node.value)
  walk.entered.add(node.value)
  walk.stack.push(null)
  const { value, entry } = node
  const keys = Array.isArray(value) ? value.keys() : Object.keys(value)
  for (const key of keys) if (written(entry, key)) push(walk, node, key, getProp(value, key))
}

/** Walks the tree below a place depth first; a marker (null) closes the node entered before it. */
const walkFrom = (walk: Walk, place: Place): void => {
  if (!isObjectLike(place.value)) return
  walk.stack.push(new Root(place.value, entryAt(walk.entryRoot, place.path), place.path))
  const entered: Node[] = []
  for (let item = walk.stack.pop(); item !== undefined; item = walk.stack.pop()) {
    if (item === null) walk.onPath.delete(entered.pop()?.value)
    else {
      entered.push(item)
      enter(walk, item)
    }
  }
}

/**
 * The entry's structure first (an object written at two places, a YAML alias, is listed at both), then each
 * reference target the entry does not hold (content of other files, places below references), each once.
 */
const collect = (root: unknown, entryData: unknown): Node[] => {
  // a bundle of one file is the entry itself: nothing was hoisted, nothing to filter
  const entryRoot = root === entryData ? undefined : entryData
  const walk: Walk = { root, entryRoot, out: [], stack: [], onPath: new Set(), entered: new Set(), targets: [] }
  walkFrom(walk, resolve(root, root, []))
  for (let i = 0; i < walk.targets.length; i++) {
    const target = itemAt(walk.targets, i)
    if (!walk.entered.has(target.value)) walkFrom(walk, target)
  }
  return walk.out
}

const cache = new WeakMap<object, readonly Visited[]>()

/**
 * Every object of the resolved tree of a bundle (`root`) whose entry document as written is `entry`, in no particular
 * order; collected on the first call for the bundle.
 */
export const resolvedObjects = (root: unknown, entry: unknown): readonly Visited[] => {
  if (!isObjectLike(root)) return []
  let objects = cache.get(root)
  if (objects === undefined) {
    objects = collect(root, entry)
    cache.set(root, objects)
  }
  return objects
}
