// Redocly's walk of a document by its type tree (Redocly CLI 2.87.0 `packages/core/src/walk.ts` `walkDocument`, MIT,
// see NOTICE), for one top-level visitor (`struct`'s `any`) on the bundle: each node is visited once per node type
// (objects by identity, scalars by place), at its resolved place with the `$ref` site it was reached through; the
// members next to a `$ref` and the composed references of a chain are walked too; a node a visitor told to ignore is
// not visited again under another type.
//
// The walk keeps the place it is at as one mutable path (a member's key pushed before it is walked, popped after) and
// materializes a path only when it is read (a report, an ignored node, a scalar's identity), and it keeps each type's
// member order in a table built once per type. It runs on an explicit stack of frames (an object's members, an array's
// items, what follows a reference's target) instead of recursion, in the same order, so neither nesting nor a chain of
// references of any depth can overflow the stack.

import { isPlainObject, itemAt, toPointer, type JsonPath } from "../../../core/index.ts"
import { resolveTreeRef, type Hop, type Target } from "./document-schema-refs.ts"
import {
  isNamedType,
  SPEC_EXTENSION,
  type NormalizedNodeType,
  type NormalizedPropType,
  type NormalizedResolveTypeFn,
} from "./document-schema-types.ts"

/** A node the visitor sees: its value (a reference resolved), type, places and the key it is under. */
export interface Visit {
  readonly node: unknown
  readonly type: NormalizedNodeType
  /** Where the node is (the target of a reference). */
  readonly path: JsonPath
  /** Where the walk met it (the `$ref` site of a reference). */
  readonly rawPath: JsonPath
  readonly key: string | number
  /** The node's own member names, when the walk has read them (an object node). */
  readonly keys?: readonly string[] | undefined
  /** Redocly's `ignoreNextVisitorsOnNode`: no visitor sees the node at this place again. */
  ignore(): void
}

type Segment = string | number
type Node = Readonly<Record<string, unknown>>

/** Work left at a place of the walk: it runs when it is on top of the stack, until it removes itself. */
interface Frame {
  step(walk: Walk): void
}

/** The state of one walk. */
class Walk {
  declare readonly root: unknown
  declare readonly visit: (visit: Visit) => void
  /** The place the walk is at; replaced by a copy of a reference's target place while the target is walked. */
  declare path: Segment[]
  /** While a node reached through a `$ref` is visited: the place of the `$ref`. */
  declare site: readonly Segment[] | undefined
  declare readonly seen: Map<string, Set<unknown>>
  declare readonly composed: Set<string>
  /** The ignored places (pointers) and their values: a value not among them cannot be at an ignored place. */
  declare readonly ignored: Set<string>
  declare readonly ignoredValues: Set<unknown>
  /** The visit the visitor sees, moved to each node. */
  declare readonly current: WalkVisit
  declare readonly frames: Frame[]

  constructor(root: unknown, visit: (visit: Visit) => void) {
    this.root = root
    this.visit = visit
    this.path = []
    this.site = undefined
    this.seen = new Map()
    this.composed = new Set()
    this.ignored = new Set()
    this.ignoredValues = new Set()
    this.current = new WalkVisit(this)
    this.frames = []
  }
}

/**
 * The node being visited: one object per walk, moved to each node before the visitor sees it. Its paths are read from
 * the walk's place when they are read, so a visit is valid only while the visitor runs (a visitor copies what it keeps).
 */
class WalkVisit implements Visit {
  declare node: unknown
  declare type: NormalizedNodeType
  declare key: Segment
  declare keys: readonly string[] | undefined
  declare private readonly walk: Walk

  constructor(walk: Walk) {
    this.node = undefined
    this.type = SPEC_EXTENSION
    this.key = ""
    this.keys = undefined
    this.walk = walk
  }

  /** Moves the visit to a node (its member names when it is an object). */
  at(node: unknown, type: NormalizedNodeType, key: Segment, keys: readonly string[] | undefined): this {
    this.node = node
    this.type = type
    this.key = key
    this.keys = keys
    return this
  }

  get path(): JsonPath {
    return this.walk.path.slice()
  }

  get rawPath(): JsonPath {
    return (this.walk.site ?? this.walk.path).slice()
  }

  ignore(): void {
    this.walk.ignored.add(toPointer(this.walk.path))
    this.walk.ignoredValues.add(this.node)
  }
}

/** A reference object (the `$ref` member read first: most nodes have none). */
const isRef = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { readonly $ref?: unknown }).$ref === "string" &&
  isPlainObject(value)

type FieldType = NormalizedPropType | NormalizedResolveTypeFn

/** A type's members in walk order, built once per type. */
interface Members {
  /** The declared members, in the tree's order. */
  readonly declared: readonly string[]
  /** The position of each declared member in the tree's order. */
  readonly order: ReadonlyMap<string, number>
  /** Members besides the declared ones are walked (a catch-all type). */
  readonly open: boolean
}

const membersOfType = new WeakMap<NormalizedNodeType, Members>()

const membersTable = (type: NormalizedNodeType): Members => {
  let members = membersOfType.get(type)
  if (members === undefined) {
    const declared = Object.keys(type.properties)
    const order = new Map(declared.map((name, index) => [name, index]))
    const open = type.additionalProperties !== undefined && type.additionalProperties !== null
    members = { declared, order, open }
    membersOfType.set(type, members)
  }
  return members
}

/** The type of a member as the walk decides it (Redocly's `walkProp`): a node type, a scalar or nothing. */
const memberField = (type: NormalizedNodeType, name: string, value: unknown): NormalizedPropType => {
  const extension = type.extensionsPrefix !== undefined && name.startsWith(type.extensionsPrefix)
  let field: FieldType = Object.hasOwn(type.properties, name) ? type.properties[name] : undefined
  if (field === undefined && !extension) field = type.additionalProperties
  if (typeof field === "function") field = field(value, name)
  return extension && !isNamedType(field) ? SPEC_EXTENSION : field
}

/**
 * Starts a member (at the walk's place plus its key) when its type is a node type or resolves to one: its key is
 * pushed (true; the frame that walks the members pops it when the member's work is done).
 */
const startMember = (walk: Walk, type: NormalizedNodeType, name: string, value: unknown): boolean => {
  const field = memberField(type, name, value)
  if (isNamedType(field)) {
    walk.path.push(name)
    startNode(walk, value, field, name)
    return true
  }
  if (field?.directResolveAs !== undefined) {
    walk.path.push(name)
    startNode(walk, { $ref: value }, field.directResolveAs, name)
    return true
  }
  // a reference in a scalar field is resolved, but nothing visits a scalar
  return false
}

/** The declared members of a node in the tree's order: as bits of two words (at most 64 members), else sorted. */
class DeclaredOrder {
  declare readonly names: readonly string[] | undefined
  declare low: number
  declare high: number

  constructor(members: Members, names: readonly string[]) {
    const { declared, order } = members
    this.low = 0
    this.high = 0
    if (declared.length > 64) {
      const found: [number, string][] = []
      for (const name of names) {
        const position = order.get(name)
        if (position !== undefined) found.push([position, name])
      }
      this.names = found.sort((left, right) => left[0] - right[0]).map((entry) => entry[1])
      return
    }
    this.names = undefined
    for (const name of names) {
      const position = order.get(name)
      if (position === undefined) continue
      if (position < 32) this.low |= 1 << position
      else this.high |= 1 << (position - 32)
    }
  }

  /** The next declared member present (lowest position first), or undefined. */
  next(declared: readonly string[], index: number): string | undefined {
    if (this.names !== undefined) return this.names[index]
    const word = this.low !== 0 ? 0 : 1
    const bits = word === 0 ? this.low : this.high
    if (bits === 0) return undefined
    const lowest = bits & -bits
    if (word === 0) this.low &= bits - 1
    else this.high &= bits - 1
    return itemAt(declared, word * 32 + 31 - Math.clz32(lowest))
  }
}

/** The members of an object after its visit: the declared ones first (in the tree's order), then the others. */
class ObjectFrame implements Frame {
  declare readonly type: NormalizedNodeType
  declare readonly node: Node
  declare readonly keys: readonly string[]
  declare readonly members: Members
  declare readonly declared: DeclaredOrder
  /** The declared members are walked; then the index of the next other member. */
  declare others: boolean
  declare index: number
  /** A member's key is on the walk's path. */
  declare pushed: boolean

  constructor(type: NormalizedNodeType, node: Node, keys: readonly string[]) {
    this.type = type
    this.node = node
    this.keys = keys
    this.members = membersTable(type)
    this.declared = new DeclaredOrder(this.members, keys)
    this.others = false
    this.index = 0
    this.pushed = false
  }

  step(walk: Walk): void {
    if (this.pushed) walk.path.pop()
    this.pushed = false
    const name = this.others ? this.nextOther() : this.nextDeclared()
    if (name === undefined) {
      walk.frames.pop()
      return
    }
    const value = this.node[name]
    if (value !== undefined) this.pushed = startMember(walk, this.type, name, value)
  }

  nextDeclared(): string | undefined {
    const name = this.declared.next(this.members.declared, this.index)
    if (name !== undefined) {
      this.index++
      return name
    }
    this.others = true
    // only a catch-all type or one with extensions walks members besides the declared ones
    this.index = this.members.open || this.type.extensionsPrefix !== undefined ? 0 : this.keys.length
    return this.nextOther()
  }

  nextOther(): string | undefined {
    const { order, open } = this.members
    const prefix = this.type.extensionsPrefix
    while (this.index < this.keys.length) {
      const name = itemAt(this.keys, this.index++)
      if (order.has(name) || !(open || (prefix !== undefined && name.startsWith(prefix)))) continue
      return name
    }
    return undefined
  }
}

/** The items of an array after its visit. */
class ItemsFrame implements Frame {
  declare readonly items: readonly unknown[]
  declare readonly itemsType: FieldType
  declare index: number

  constructor(items: readonly unknown[], itemsType: FieldType) {
    this.items = items
    this.itemsType = itemsType
    this.index = 0
  }

  step(walk: Walk): void {
    if (this.index > 0) walk.path.pop()
    const index = this.index++
    if (index >= this.items.length) {
      walk.frames.pop()
      return
    }
    const item = this.items[index]
    walk.path.push(index)
    const chosen = this.itemsType
    let itemType = typeof chosen === "function" ? chosen(item, toPointer(walk.path)) : chosen
    let value = item
    if (!isNamedType(itemType) && itemType?.directResolveAs !== undefined) {
      itemType = itemType.directResolveAs
      value = { $ref: item }
    }
    if (isNamedType(itemType)) startNode(walk, value, itemType, index)
  }
}

/** The members written next to `$ref` (those the target does not share), walked at the reference's place. */
class SiblingsFrame implements Frame {
  declare readonly type: NormalizedNodeType
  declare readonly node: Node
  declare readonly resolved: Node
  declare readonly keys: readonly string[]
  declare index: number
  declare pushed: boolean

  constructor(type: NormalizedNodeType, node: Node, target: unknown) {
    this.type = type
    this.node = node
    this.resolved = isPlainObject(target) ? target : {}
    this.keys = Object.keys(node)
    this.index = 0
    this.pushed = false
  }

  step(walk: Walk): void {
    if (this.pushed) walk.path.pop()
    this.pushed = false
    while (this.index < this.keys.length) {
      const name = itemAt(this.keys, this.index++)
      if (name === "$ref" || this.node[name] === this.resolved[name]) continue
      this.pushed = startMember(walk, this.type, name, this.node[name])
      return
    }
    walk.frames.pop()
  }
}

/** What follows a reference's target (walked at the target's place): the reference's place back, the chain, siblings. */
class RefFrame implements Frame {
  declare readonly type: NormalizedNodeType
  declare readonly node: Node
  declare readonly key: Segment
  declare readonly site: Segment[]
  declare readonly hop: Hop | undefined
  declare readonly target: unknown
  declare readonly siblings: boolean
  declare phase: number

  constructor(
    at: { readonly walk: Walk; readonly node: Node; readonly type: NormalizedNodeType; readonly key: Segment },
    target: Target,
    siblings: boolean,
  ) {
    this.type = at.type
    this.node = at.node
    this.key = at.key
    this.site = at.walk.path
    this.hop = target.hop
    this.target = target.node
    this.siblings = siblings
    this.phase = 0
  }

  step(walk: Walk): void {
    walk.path = this.site
    const phase = this.phase++
    if (phase === 0) {
      const hop = this.hop
      // the first composed reference of the chain, walked at its own place (the rest of the chain follows from it)
      if (hop !== undefined && !walk.composed.has(keyOf(this.type, hop.path))) {
        walk.path = hop.path.slice()
        startNode(walk, hop.node, this.type, this.key)
      }
    } else if (phase === 1 && this.siblings) walk.frames.push(new SiblingsFrame(this.type, this.node, this.target))
    else walk.frames.pop()
  }
}

const keyOf = (type: NormalizedNodeType, path: readonly Segment[]): string => `${type.name}::${toPointer(path)}`

/** True when the node at the walk's place was told to be ignored. */
const isIgnored = (walk: Walk, node: unknown): boolean =>
  walk.ignored.size !== 0 && walk.ignoredValues.has(node) && walk.ignored.has(toPointer(walk.path))

/** The nodes of one type seen so far: objects by identity, scalars by place. */
const seenOf = (walk: Walk, type: NormalizedNodeType): Set<unknown> => {
  let seen = walk.seen.get(type.name)
  if (seen === undefined) {
    seen = new Set()
    walk.seen.set(type.name, seen)
  }
  return seen
}

/** Calls the visitor unless the node was told to be ignored at this place. */
const visitNode = (walk: Walk, visit: WalkVisit): void => {
  if (!isIgnored(walk, visit.node)) walk.visit(visit)
}

/** Visits the node at the walk's place (met at `walk.site`, else there) once per type; its members are walked next. */
const visitOnce = (walk: Walk, node: unknown, type: NormalizedNodeType, key: Segment): void => {
  const object = isPlainObject(node) ? node : undefined
  const container = object !== undefined || Array.isArray(node)
  const seenKey = container ? node : toPointer(walk.site ?? walk.path)
  // recorded as seen before the visit (one lookup; nothing the visitor does reads it)
  const seen = seenOf(walk, type)
  const size = seen.size
  if (seen.add(seenKey).size === size) return
  if (object === undefined) {
    visitNode(walk, walk.current.at(node, type, key, undefined))
    if (Array.isArray(node) && type.items !== undefined) walk.frames.push(new ItemsFrame(node, type.items))
    return
  }
  // the member names are read once, for the visitor and the walk
  const keys = Object.keys(object)
  visitNode(walk, walk.current.at(node, type, key, keys))
  walk.frames.push(new ObjectFrame(type, object, keys))
}

/** Redocly's `walkNode` for a value at the walk's place. */
const startNode = (walk: Walk, node: unknown, type: NormalizedNodeType, key: Segment): void => {
  if (isRef(node)) {
    startRef(walk, node, type, key)
    return
  }
  walk.site = undefined
  visitOnce(walk, node, type, key)
}

/** Redocly's `walkNode` for a reference at the walk's place: its target, the chain's composed references, siblings. */
const startRef = (walk: Walk, node: Node, type: NormalizedNodeType, key: Segment): void => {
  const composed = Object.keys(node).length > 1
  const composedSeen = composed && markComposed(walk, keyOf(type, walk.path))
  const target = resolveTreeRef(walk.root, node)
  if (target === undefined) return
  walk.frames.push(new RefFrame({ walk, node, type, key }, target, composed && !composedSeen))
  walk.site = walk.path
  walk.path = target.path.slice()
  visitOnce(walk, target.node, type, key)
}

/** Records a composed reference as walked; true when it was walked before. */
const markComposed = (walk: Walk, key: string): boolean => {
  const seen = walk.composed.has(key)
  walk.composed.add(key)
  return seen
}

/**
 * Walks the document from its root type, calling `visit` on each node a top-level visitor sees. A visit's paths are
 * valid while `visit` runs.
 */
export const walkDocument = (root: unknown, rootType: NormalizedNodeType, visit: (visit: Visit) => void): void => {
  const walk = new Walk(root, visit)
  startNode(walk, root, rootType, "")
  const frames = walk.frames
  for (let top = frames.at(-1); top !== undefined; top = frames.at(-1)) top.step(walk)
}
