// Redocly's walk of a document by its type tree (Redocly CLI 2.87.0 `packages/core/src/walk.ts` `walkDocument`, MIT,
// see NOTICE), for one top-level visitor (`struct`'s `any`) on the bundle: each node is visited once per node type
// (objects by identity, scalars by place), at its resolved place with the `$ref` site it was reached through; the
// members next to a `$ref` and the composed references of a chain are walked too; a node a visitor told to ignore is
// not visited again under another type.
//
// The walk keeps the place it is at as one mutable path (a member's key pushed before it is walked, popped after) and
// materializes a path only when it is read (a report, an ignored node, a scalar's identity), and it keeps each type's
// member order in a table built once per type: no array, closure or result object per node besides the visit.

import { isPlainObject, itemAt, toPointer, type JsonPath } from "@aspec/lint-core"
import { resolveTreeRef, type Hop } from "./document-schema-refs.ts"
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
const isRef = (value: unknown): value is Readonly<Record<string, unknown>> =>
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

/** The last type looked up (the walk asks twice per node). */
let lastType: NormalizedNodeType | undefined
let lastMembers: Members | undefined

const membersTable = (type: NormalizedNodeType): Members => {
  if (type === lastType && lastMembers !== undefined) return lastMembers
  let members = membersOfType.get(type)
  if (members === undefined) {
    const declared = Object.keys(type.properties)
    const order = new Map(declared.map((name, index) => [name, index]))
    const open = type.additionalProperties !== undefined && type.additionalProperties !== null
    members = { declared, order, open }
    membersOfType.set(type, members)
  }
  lastType = type
  lastMembers = members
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
 * Walks a member (at the walk's place plus its key), when its type is a node type or resolves to one. A value that is
 * no reference goes straight to `visitOnce`: the walk recurses through three frames per level (`visitOnce`,
 * `walkDeclared` or `walkOthers`, `walkMember`), which bounds how deeply nested a document it walks.
 */
const walkMember = (walk: Walk, type: NormalizedNodeType, name: string, value: unknown): void => {
  const field = memberField(type, name, value)
  if (isNamedType(field)) {
    walk.path.push(name)
    if (isRef(value)) walkRef(walk, value, field, name)
    else {
      walk.site = undefined
      visitOnce(walk, value, field, name)
    }
    walk.path.pop()
  } else if (field?.directResolveAs !== undefined) {
    walk.path.push(name)
    walkNode(walk, { $ref: value }, field.directResolveAs, name)
    walk.path.pop()
  }
  // a reference in a scalar field is resolved, but nothing visits a scalar
}

/** The declared members among `names`, in the tree's order. */
const sortedDeclared = (order: ReadonlyMap<string, number>, names: readonly string[]): string[] => {
  const found: [number, string][] = []
  for (const name of names) {
    const position = order.get(name)
    if (position !== undefined) found.push([position, name])
  }
  return found.sort((left, right) => left[0] - right[0]).map((entry) => entry[1])
}

/** Walks the members of `names` present in the node, in that order. */
const walkSorted = (
  walk: Walk,
  type: NormalizedNodeType,
  node: Readonly<Record<string, unknown>>,
  names: readonly string[],
) => {
  for (const name of names) {
    const value = node[name]
    if (value !== undefined) walkMember(walk, type, name, value)
  }
}

/**
 * The declared members of a node in the tree's order: the positions of the node's declared members as the bits of two
 * words (a type declares at most 64 members, else they are sorted), walked lowest first.
 */
const walkDeclared = (
  walk: Walk,
  type: NormalizedNodeType,
  node: Readonly<Record<string, unknown>>,
  names: readonly string[],
) => {
  const { declared, order } = membersTable(type)
  if (declared.length > 64) {
    walkSorted(walk, type, node, sortedDeclared(order, names))
    return
  }
  let low = 0
  let high = 0
  for (const name of names) {
    const position = order.get(name)
    if (position === undefined) continue
    if (position < 32) low |= 1 << position
    else high |= 1 << (position - 32)
  }
  for (let word = 0; word < 2; word++)
    for (let bits = word === 0 ? low : high; bits !== 0; bits &= bits - 1) {
      const name = itemAt(declared, word * 32 + 31 - Math.clz32(bits & -bits))
      const value = node[name]
      if (value !== undefined) walkMember(walk, type, name, value)
    }
}

/** The members of an object after its declared ones: the others (or only the extensions), in the node's order. */
const walkOthers = (
  walk: Walk,
  type: NormalizedNodeType,
  node: Readonly<Record<string, unknown>>,
  names: readonly string[],
) => {
  const { order, open } = membersTable(type)
  const prefix = type.extensionsPrefix
  if (!open && prefix === undefined) return
  for (const name of names) {
    if (order.has(name) || !(open || (prefix !== undefined && name.startsWith(prefix)))) continue
    const value = node[name]
    if (value !== undefined) walkMember(walk, type, name, value)
  }
}

const walkItems = (walk: Walk, type: NormalizedNodeType, items: readonly unknown[]): void => {
  const itemsType = type.items
  if (itemsType === undefined) return
  const chosen = typeof itemsType === "function"
  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    walk.path.push(index)
    let itemType = chosen ? itemsType(item, toPointer(walk.path)) : itemsType
    let value = item
    if (!isNamedType(itemType) && itemType?.directResolveAs !== undefined) {
      itemType = itemType.directResolveAs
      value = { $ref: item }
    }
    if (isNamedType(itemType)) walkNode(walk, value, itemType, index)
    walk.path.pop()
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

/** Visits the node at the walk's place (met at `walk.site`, else there) once per type and walks its members. */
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
    if (Array.isArray(node)) walkItems(walk, type, node)
    return
  }
  // the member names are read once, for the visitor and the walk
  const keys = Object.keys(object)
  visitNode(walk, walk.current.at(node, type, key, keys))
  // the members in walk order: the declared ones first (in the tree's order), then the others
  walkDeclared(walk, type, object, keys)
  walkOthers(walk, type, object, keys)
}

/** Redocly's `walkNode` for a value at the walk's place. */
const walkNode = (walk: Walk, node: unknown, type: NormalizedNodeType, key: Segment): void => {
  if (isRef(node)) {
    walkRef(walk, node, type, key)
    return
  }
  walk.site = undefined
  visitOnce(walk, node, type, key)
}

/** Redocly's `walkNode` for a reference at the walk's place: its target, the chain's composed references, siblings. */
const walkRef = (walk: Walk, node: Readonly<Record<string, unknown>>, type: NormalizedNodeType, key: Segment): void => {
  const composed = Object.keys(node).length > 1
  const composedSeen = composed && markComposed(walk, keyOf(type, walk.path))
  const target = resolveTreeRef(walk.root, node)
  if (target === undefined) return
  const site = walk.path
  walk.path = target.path.slice()
  walk.site = site
  visitOnce(walk, target.node, type, key)
  walk.path = site
  walkChain(walk, type, target.chain, key)
  if (composed && !composedSeen) walkSiblings(walk, type, node, target.node)
}

/** Records a composed reference as walked; true when it was walked before. */
const markComposed = (walk: Walk, key: string): boolean => {
  const seen = walk.composed.has(key)
  walk.composed.add(key)
  return seen
}

/** The members written next to `$ref` (those the target does not share), walked at the reference's place. */
const walkSiblings = (
  walk: Walk,
  type: NormalizedNodeType,
  node: Readonly<Record<string, unknown>>,
  target: unknown,
): void => {
  const resolved = isPlainObject(target) ? target : {}
  for (const name of Object.keys(node))
    if (name !== "$ref" && node[name] !== resolved[name]) walkMember(walk, type, name, node[name])
}

/** The first composed reference a resolution passed through (the rest of the chain follows from it). */
const walkChain = (walk: Walk, type: NormalizedNodeType, chain: readonly Hop[], key: Segment): void => {
  const hop = chain[0]
  if (hop === undefined || walk.composed.has(keyOf(type, hop.path))) return
  const site = walk.path
  walk.path = hop.path.slice()
  walkNode(walk, hop.node, type, key)
  walk.path = site
}

/**
 * Walks the document from its root type, calling `visit` on each node a top-level visitor sees. A visit's paths are
 * valid while `visit` runs.
 */
export const walkDocument = (root: unknown, rootType: NormalizedNodeType, visit: (visit: Visit) => void): void => {
  walkNode(new Walk(root, visit), root, rootType, "")
}
