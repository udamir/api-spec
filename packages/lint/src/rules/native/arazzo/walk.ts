// Redocly's walk of an Arazzo description by its type tree (Redocly CLI 2.87.0 `walk.ts` `walkDocument`, MIT, see
// NOTICE), as the enter and leave events of each typed node: a node is visited once per type (objects by identity,
// scalars by place) at the place a `$ref` resolves to, the declared members first in the type's order, then the
// others; a node of a type a rule's nested `Workflow` visitor visits is entered again (`again`) in each other workflow
// that reaches it, as Redocly's nested visitors are. The events of one document are computed once and replayed for every Arazzo rule. JSON Schemas and security
// schemes are not entered: no Arazzo rule visits their types.

import { isPlainObject, toPointer, type JsonPath } from "../../../core/index.ts"
import { REDOCLY_MESSAGES } from "../schema/document-schema-messages.ts"
import { resolveTreeRef } from "../schema/document-schema-refs.ts"
import { checkNode, type StructContext } from "../schema/document-schema-struct.ts"
import { treeOf } from "../schema/document-schema-trees.ts"
import {
  isNamedType,
  SPEC_EXTENSION,
  type NormalizedNodeType,
  type NormalizedPropType,
  type NormalizedResolveTypeFn,
} from "../schema/document-schema-types.ts"

/** Redocly's Arazzo spec versions: `arazzo1` (1.0.x) and `arazzo1_1` (1.1.x). */
export type ArazzoVersion = "arazzo1" | "arazzo1_1"

/** One typed node entered or left. */
export interface WalkEvent {
  readonly enter: boolean
  /** The Redocly type name (`Workflow`, `Step`, `OnSuccessActionList`, ...). */
  readonly type: string
  /** The value (a `$ref` resolved). */
  readonly node: unknown
  /** Where the value is. */
  readonly path: JsonPath
  /** The key the node is under at the place the walk met it. */
  readonly key: string | number
  /** A node seen before, entered again for a nested visitor (another workflow shares it through `$ref`). */
  readonly again: boolean
  /**
   * `struct` found the node malformed and told the walk to ignore it (Redocly's `ignoreNextVisitorsOnNode`: a list
   * that is no array, an object that is no object, a member of the wrong type); the rules after it skip the node.
   */
  readonly ignored: boolean
}

export interface Walked {
  readonly version: ArazzoVersion
  readonly events: readonly WalkEvent[]
}

/** The types whose subtrees no Arazzo rule visits. */
const NOT_ENTERED = new Set(["Schema", "NamedInputs", "SecurityScheme"])

/** The spec version of an Arazzo description as Redocly detects it (`1.1.x`: `arazzo1_1`; anything else `arazzo1`). */
export const arazzoVersionOf = (root: unknown): ArazzoVersion => {
  const version = isPlainObject(root) ? root["arazzo"] : undefined
  return typeof version === "string" && version.startsWith("1.1") ? "arazzo1_1" : "arazzo1"
}

type FieldType = NormalizedPropType | NormalizedResolveTypeFn

interface State {
  readonly root: unknown
  readonly events: WalkEvent[]
  readonly seen: Map<string, Map<unknown, Set<unknown>>>
  /** Types a nested visitor of `Workflow` visits: entered again in each workflow that reaches them. */
  readonly reenter: ReadonlySet<string>
  /** The workflow being walked (null outside workflows). */
  workflow: unknown
  /** True while walking below a node entered again. */
  again: boolean
  readonly struct: Omit<StructContext, "report">
}

const isRef = (value: unknown): value is Readonly<Record<string, unknown>> =>
  isPlainObject(value) && typeof value["$ref"] === "string"

/** The type a member is walked as (Redocly's `walkProp`); undefined for a scalar or an untyped member. */
const memberType = (type: NormalizedNodeType, name: string, value: unknown): NormalizedNodeType | undefined => {
  const extension = type.extensionsPrefix !== undefined && name.startsWith(type.extensionsPrefix)
  let field: FieldType = Object.hasOwn(type.properties, name) ? type.properties[name] : undefined
  if (field === undefined && !extension) field = type.additionalProperties
  if (typeof field === "function") field = field(value, name)
  if (extension && !isNamedType(field)) return SPEC_EXTENSION
  return isNamedType(field) ? field : undefined
}

/** The members of an object in walk order: the declared ones first, then the others (or only the extensions). */
const membersOf = (type: NormalizedNodeType, node: Readonly<Record<string, unknown>>): string[] => {
  const declared = Object.keys(type.properties)
  const others = Object.keys(node).filter((key) => !declared.includes(key))
  if (type.additionalProperties !== undefined && type.additionalProperties !== null) return [...declared, ...others]
  const prefix = type.extensionsPrefix
  return prefix === undefined ? declared : [...declared, ...others.filter((key) => key.startsWith(prefix))]
}

const walkChildren = (state: State, type: NormalizedNodeType, node: unknown, path: JsonPath): void => {
  if (Array.isArray(node)) {
    const items = type.items
    if (items === undefined) return
    node.forEach((item: unknown, index) => {
      const itemPath = [...path, index]
      const itemType = typeof items === "function" ? items(item, toPointer(itemPath)) : items
      /* v8 ignore next -- every list of the Arazzo trees types its items */
      if (isNamedType(itemType)) walkNode(state, item, itemType, { at: itemPath, key: index })
    })
  } else if (isPlainObject(node))
    for (const name of membersOf(type, node)) {
      const value = node[name]
      if (value === undefined) continue
      const child = memberType(type, name, value)
      if (child !== undefined) walkNode(state, value, child, { at: [...path, name], key: name })
    }
}

/** True when `struct` tells the walk to ignore the node. */
const structIgnores = (
  state: State,
  at: { node: unknown; type: NormalizedNodeType; path: JsonPath; key: string | number },
): boolean => {
  if (NOT_ENTERED.has(at.type.name)) return false
  let ignored = false
  const visit = { ...at, rawPath: at.path, ignore: () => (ignored = true) }
  checkNode(visit, { ...state.struct, report: () => undefined })
  return ignored
}

/** Whether a node is walked: first seen, or seen before but entered again in another workflow (`again`). */
const visitOf = (state: State, type: string, seenKey: unknown): { walk: boolean; again: boolean } => {
  let seen = state.seen.get(type)
  if (seen === undefined) {
    seen = new Map()
    state.seen.set(type, seen)
  }
  const workflows = seen.get(seenKey)
  if (workflows === undefined) {
    seen.set(seenKey, new Set([state.workflow]))
    return { walk: true, again: state.again }
  }
  if (!state.reenter.has(type) || state.workflow === null || workflows.has(state.workflow))
    return { walk: false, again: true }
  workflows.add(state.workflow)
  return { walk: true, again: true }
}

interface Place {
  readonly at: JsonPath
  readonly key: string | number
}

const walkNode = (state: State, value: unknown, type: NormalizedNodeType, { at, key }: Place) => {
  const target = isRef(value) ? resolveTreeRef(state.root, value) : { node: value, path: at }
  if (target === undefined || target.node === undefined) return
  const { node, path } = target
  const visit = visitOf(state, type.name, isPlainObject(node) || Array.isArray(node) ? node : toPointer(path))
  if (!visit.walk) return
  const outer = { workflow: state.workflow, again: state.again }
  if (type.name === "Workflow") state.workflow = node
  state.again = visit.again
  const ignored = structIgnores(state, { node, type, path, key })
  const event = { type: type.name, node, path, key, again: visit.again, ignored }
  state.events.push({ ...event, enter: true })
  if (!NOT_ENTERED.has(type.name)) walkChildren(state, type, node, path)
  state.events.push({ ...event, enter: false })
  state.workflow = outer.workflow
  state.again = outer.again
}

const cache = new WeakMap<object, Map<string, Walked>>()

const NONE: ReadonlySet<string> = new Set()

/**
 * The walk of an Arazzo description, computed once per document object and set of re-entered types: the types of a
 * rule's nested `Workflow` visitors, whose nodes Redocly's walk enters again in each workflow that shares them.
 */
export const walkArazzo = (root: unknown, reenter: ReadonlySet<string> = NONE): Walked => {
  const key = [...reenter].sort().join(",")
  const byKey = isPlainObject(root) ? (cache.get(root) ?? new Map<string, Walked>()) : new Map<string, Walked>()
  const cached = byKey.get(key)
  if (cached !== undefined) return cached
  const version = arazzoVersionOf(root)
  const struct = {
    resolve: (value: unknown) => (isRef(value) ? resolveTreeRef(root, value)?.node : value),
    booleanSchemas: false,
    messages: REDOCLY_MESSAGES,
  }
  const state: State = {
    root,
    events: [],
    seen: new Map(),
    reenter,
    workflow: null,
    again: false,
    struct,
  }
  walkNode(state, root, treeOf(version, true).Root, { at: [], key: "" })
  const walked: Walked = { version, events: state.events }
  byKey.set(key, walked)
  if (isPlainObject(root)) cache.set(root, byKey)
  return walked
}
