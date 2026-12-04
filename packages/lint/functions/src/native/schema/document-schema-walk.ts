// Redocly's walk of a document by its type tree (Redocly CLI 2.87.0 `packages/core/src/walk.ts` `walkDocument`, MIT,
// see NOTICE), for one top-level visitor (`struct`'s `any`) on the bundle: each node is visited once per node type
// (objects by identity, scalars by place), at its resolved place with the `$ref` site it was reached through; the
// members next to a `$ref` and the composed references of a chain are walked too; a node a visitor told to ignore is
// not visited again under another type.

import { isPlainObject, toPointer, type JsonPath } from "@fast-lint/core"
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
  /** Redocly's `ignoreNextVisitorsOnNode`: no visitor sees the node at this place again. */
  ignore(): void
}

interface Walk {
  readonly root: unknown
  readonly visit: (visit: Visit) => void
  readonly seen: Map<string, Set<unknown>>
  readonly composed: Set<string>
  readonly ignored: Set<string>
}

const isRef = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isPlainObject(value) && typeof value["$ref"] === "string"

const hasSiblings = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isRef(value) && Object.keys(value).length > 1

type FieldType = NormalizedPropType | NormalizedResolveTypeFn

/** The declared type of a member, else the catch-all (not for extensions). */
const declaredField = (type: NormalizedNodeType, name: string, extension: boolean): FieldType => {
  const field = Object.hasOwn(type.properties, name) ? type.properties[name] : undefined
  return field === undefined && !extension ? type.additionalProperties : field
}

/** The type of a member as the walk decides it (Redocly's `walkProp`), and the value to walk. */
const memberType = (
  type: NormalizedNodeType,
  name: string,
  value: unknown,
): { type: NormalizedNodeType; value: unknown } | undefined => {
  const extension = type.extensionsPrefix !== undefined && name.startsWith(type.extensionsPrefix)
  let field = declaredField(type, name, extension)
  if (typeof field === "function") field = field(value, name)
  if (extension && !isNamedType(field)) field = SPEC_EXTENSION
  if (!isNamedType(field) && field?.directResolveAs !== undefined)
    return { type: field.directResolveAs, value: { $ref: value } }
  // a reference in a scalar field is resolved, but nothing visits a scalar
  return isNamedType(field) ? { type: field, value } : undefined
}

const walkMember = (walk: Walk, type: NormalizedNodeType, member: { name: string; value: unknown; at: JsonPath }) => {
  const found = memberType(type, member.name, member.value)
  if (found === undefined) return
  walkNode(walk, found.value, found.type, { path: [...member.at, member.name], key: member.name })
}

const declaredKeys = new WeakMap<NormalizedNodeType, { readonly list: string[]; readonly set: Set<string> }>()

/** The declared members of a type, in the tree's order. */
const declaredOf = (type: NormalizedNodeType): { readonly list: string[]; readonly set: Set<string> } => {
  let declared = declaredKeys.get(type)
  if (declared === undefined) {
    const list = Object.keys(type.properties)
    declared = { list, set: new Set(list) }
    declaredKeys.set(type, declared)
  }
  return declared
}

/** The members of an object in walk order: the declared ones first, then the others (or only the extensions). */
const membersOf = (type: NormalizedNodeType, node: Readonly<Record<string, unknown>>): string[] => {
  const declared = declaredOf(type)
  const prefix = type.extensionsPrefix
  if (type.additionalProperties !== undefined && type.additionalProperties !== null)
    return [...declared.list, ...Object.keys(node).filter((key) => !declared.set.has(key))]
  if (prefix === undefined) return declared.list
  return [...declared.list, ...Object.keys(node).filter((key) => !declared.set.has(key) && key.startsWith(prefix))]
}

const walkItems = (walk: Walk, type: NormalizedNodeType, items: readonly unknown[], at: JsonPath): void => {
  const itemsType = type.items
  if (itemsType === undefined) return
  items.forEach((item, index) => {
    const path = [...at, index]
    let itemType = typeof itemsType === "function" ? itemsType(item, toPointer(path)) : itemsType
    let value = item
    if (!isNamedType(itemType) && itemType?.directResolveAs !== undefined) {
      itemType = itemType.directResolveAs
      value = { $ref: item }
    }
    if (isNamedType(itemType)) walkNode(walk, value, itemType, { path, key: index })
  })
}

const walkChildren = (walk: Walk, type: NormalizedNodeType, node: unknown, at: JsonPath): void => {
  if (Array.isArray(node)) walkItems(walk, type, node, at)
  else if (isPlainObject(node))
    for (const name of membersOf(type, node)) {
      const value = Object.hasOwn(node, name) ? node[name] : undefined
      if (value !== undefined) walkMember(walk, type, { name, value, at })
    }
}

const keyOf = (type: NormalizedNodeType, path: JsonPath): string => `${type.name}::${toPointer(path)}`

/** Visits the node once per type and walks its members; true when it was not seen before. */
const visitOnce = (walk: Walk, visit: Visit): boolean => {
  const seenKey = isPlainObject(visit.node) || Array.isArray(visit.node) ? visit.node : toPointer(visit.rawPath)
  const seen = walk.seen.get(visit.type.name) ?? new Set<unknown>()
  walk.seen.set(visit.type.name, seen)
  if (seen.has(seenKey)) return false
  if (walk.ignored.size === 0 || !walk.ignored.has(toPointer(visit.path))) walk.visit(visit)
  seen.add(seenKey)
  walkChildren(walk, visit.type, visit.node, visit.path)
  return true
}

const NO_HOPS: readonly Hop[] = []

interface Place {
  readonly path: JsonPath
  readonly key: string | number
}

/** Records a composed reference as walked; true when it was walked before. */
const markComposed = (walk: Walk, key: string): boolean => {
  const seen = walk.composed.has(key)
  walk.composed.add(key)
  return seen
}

/** Redocly's `walkNode`. */
const walkNode = (walk: Walk, node: unknown, type: NormalizedNodeType, place: Place): void => {
  const composed = hasSiblings(node)
  const composedSeen = composed && markComposed(walk, keyOf(type, place.path))
  const target = isRef(node) ? resolveTreeRef(walk.root, node) : { node, path: place.path, chain: NO_HOPS }
  if (target === undefined) return
  const visit: Visit = {
    node: target.node,
    type,
    path: target.path,
    rawPath: place.path,
    key: place.key,
    ignore: () => walk.ignored.add(toPointer(target.path)),
  }
  visitOnce(walk, visit)
  walkChain(walk, type, target.chain, place.key)
  if (hasSiblings(node) && !composedSeen) walkSiblings(walk, type, node, { target: target.node, at: place.path })
}

/** The members written next to `$ref` (those the target does not share), walked at the reference's place. */
const walkSiblings = (
  walk: Walk,
  type: NormalizedNodeType,
  node: Readonly<Record<string, unknown>>,
  place: { readonly target: unknown; readonly at: JsonPath },
): void => {
  const resolved = isPlainObject(place.target) ? place.target : {}
  for (const name of Object.keys(node))
    if (name !== "$ref" && node[name] !== resolved[name])
      walkMember(walk, type, { name, value: node[name], at: place.at })
}

/** The first composed reference a resolution passed through (the rest of the chain follows from it). */
const walkChain = (walk: Walk, type: NormalizedNodeType, chain: readonly Hop[], key: string | number): void => {
  const hop = chain[0]
  if (hop !== undefined && !walk.composed.has(keyOf(type, hop.path)))
    walkNode(walk, hop.node, type, { path: hop.path, key })
}

/** Walks the document from its root type, calling `visit` on each node a top-level visitor sees. */
export const walkDocument = (root: unknown, rootType: NormalizedNodeType, visit: (visit: Visit) => void): void => {
  const walk: Walk = { root, visit, seen: new Map(), composed: new Set(), ignored: new Set() }
  walkNode(walk, root, rootType, { path: [], key: "" })
}
