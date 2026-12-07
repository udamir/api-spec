// Canonical traversal helpers of the TypeScript rule API (04 §4.3): simple, documented versions over model nodes.

import { getArray, getProp, getString, isObject, type ModelNode } from "@api-spec/lint-core"
import type { Node } from "./node.ts"
import { internals } from "./registry.ts"
import type { ModelStore } from "./store.ts"

/** Fields by name; a later definition does not replace an earlier one, except as noted per helper. */
export type FieldMap = ReadonlyMap<string, ModelNode>

const SUCCESS = /^2(?:\d\d|XX)$/i

/** Members of an object, none for anything else. */
const members = (value: unknown): [string, unknown][] => (isObject(value) ? Object.entries(value) : [])
const EMPTY_FIELDS: FieldMap = new Map()

interface Walk {
  readonly store: ModelStore
  readonly out: Map<string, ModelNode>
  readonly seen: Set<Node>
}

const propertyFields = (walk: Walk, node: Node): void => {
  for (const [name, value] of members(getProp(node.value, "properties"))) {
    const field = walk.store.childOf(node, value)
    if (field !== undefined && !walk.out.has(name)) walk.out.set(name, field)
  }
}

/** Top-level properties of a schema node, through references, `allOf` members and `$ref` next to keywords. */
const schemaFields = (walk: Walk, schema: Node | undefined): void => {
  const node = schema?.deref()
  if (node === undefined || walk.seen.has(node)) return
  walk.seen.add(node)
  propertyFields(walk, node)
  for (const member of getArray(node.value, "allOf") ?? []) schemaFields(walk, walk.store.childOf(node, member))
  if (node.target !== null) schemaFields(walk, node.target)
}

/** Fields of every media type schema of a request body or response (3.x), or of its `schema` (2.0). */
const bodyFields = (walk: Walk, holder: Node | undefined): void => {
  const body = holder?.deref()
  if (body === undefined) return
  schemaFields(walk, walk.store.childOf(body, getProp(body.value, "schema")))
  for (const [, media] of members(getProp(body.value, "content"))) {
    const mediaType = walk.store.childOf(body, media)?.deref()
    if (mediaType !== undefined) schemaFields(walk, walk.store.childOf(mediaType, getProp(mediaType.value, "schema")))
  }
}

const addParameter = (walk: Walk, parameter: Node, overwrite: boolean): void => {
  const location = getString(parameter.value, "in")
  if (location === "body") return bodyFields(walk, parameter)
  const name = getString(parameter.value, "name")
  if (name !== undefined && (overwrite || !walk.out.has(name))) walk.out.set(name, parameter)
}

const parameterFields = (walk: Walk, owner: Node, overwrite: boolean): void => {
  for (const item of getArray(owner.value, "parameters") ?? []) {
    const parameter = walk.store.childOf(owner, item)?.deref()
    if (parameter !== undefined) addParameter(walk, parameter, overwrite)
  }
}

const openapiInput = (walk: Walk, op: Node): void => {
  /* v8 ignore next -- an operation node is always a member of a path item node */
  if (op.parentNode !== null) parameterFields(walk, op.parentNode, false)
  parameterFields(walk, op, true)
  bodyFields(walk, walk.store.childOf(op, getProp(op.value, "requestBody")))
}

const openapiOutput = (walk: Walk, op: Node): void => {
  const responses = walk.store.childOf(op, getProp(op.value, "responses"))
  if (responses === undefined) return
  for (const [code, response] of members(responses.value))
    if (SUCCESS.test(code)) bodyFields(walk, walk.store.childOf(responses, response))
}

/** The messages of an AsyncAPI operation (2.x `message`, `oneOf`; 3.x `messages`) or reply, dereferenced. */
const messagesOf = (store: ModelStore, owner: Node): Node[] => {
  const single = getProp(owner.value, "message")
  const list = getArray(single, "oneOf") ?? getArray(owner.value, "messages") ?? (single === undefined ? [] : [single])
  const messages: Node[] = []
  for (const item of list) {
    const message = store.childOf(owner, item)?.deref()
    if (message !== undefined) messages.push(message)
  }
  return messages
}

const payloadFields = (walk: Walk, message: Node): void => {
  const payload = getProp(message.value, "payload")
  schemaFields(walk, walk.store.childOf(message, payload) ?? walk.store.childOf(message, getProp(payload, "schema")))
}

const asyncFields = (walk: Walk, op: Node, side: "request" | "response"): void => {
  const reply = walk.store.childOf(op, getProp(op.value, "reply"))?.deref()
  const owner = op.scope === side ? op : reply
  if (owner === undefined) return
  for (const message of messagesOf(walk.store, owner)) payloadFields(walk, message)
}

const protoFields = (walk: Walk, method: Node, side: "request" | "response"): void => {
  const ref = getString(getProp(getProp(method.value, side), "schema"), "$ref")
  const message = walk.store.first(ref === undefined ? undefined : walk.store.resolve(ref, undefined)?.value)
  if (message === undefined) return
  for (const [name, value] of members(getProp(message.value, "properties"))) {
    const field = walk.store.childOf(message, value)
    if (field !== undefined) walk.out.set(name, field)
  }
}

const collect = (op: ModelNode, side: "request" | "response"): FieldMap => {
  const found = internals(op)
  if (found === undefined) return EMPTY_FIELDS
  const walk: Walk = { store: found.store, out: new Map(), seen: new Set() }
  const { node } = found
  if (node.kind === "oas:Operation") (side === "request" ? openapiInput : openapiOutput)(walk, node)
  else if (node.kind === "asyncapi:Operation") asyncFields(walk, node, side)
  else if (node.kind === "proto:Method") protoFields(walk, node, side)
  return walk.out
}

/**
 * Input fields of an operation by name. OpenAPI: parameters (path item, then operation, which overrides) and the
 * top-level properties of every request body schema. AsyncAPI: payload properties of the messages the application
 * receives (the operation's messages for `receive`/`publish`, its reply messages for `send`). ProtoAPI: the fields
 * of the request message.
 */
export const inputFields = (op: ModelNode): FieldMap => collect(op, "request")

/**
 * Output fields of an operation by name. OpenAPI: top-level properties of the body schemas of every 2xx response.
 * AsyncAPI: payload properties of the messages the application sends. ProtoAPI: the fields of the response message.
 */
export const outputFields = (op: ModelNode): FieldMap => collect(op, "response")

/**
 * Operations of an `Api` (every canonical `Operation` of the model, callbacks and webhooks included) or of a
 * service (a ProtoAPI service's methods; an OpenAPI tag's operations, by name). Empty for any other node.
 */
export const operationsOf = (node: ModelNode): readonly ModelNode[] => {
  const found = internals(node)
  if (found === undefined) return []
  const { store, node: n } = found
  if (n.is("Api")) return store.byKind("Operation")
  if (n.kind === "proto:Service") return store.byKind("proto:Method").filter((method) => method.parentNode === n)
  if (n.kind !== "oas:Tag") return []
  const tag = getString(n.value, "name")
  return store.byKind("oas:Operation").filter((op) => getArray(op.value, "tags")?.includes(tag) === true)
}

const protoTypeRef = (value: unknown): string | undefined =>
  getString(value, "$ref") ??
  getString(getProp(value, "items"), "$ref") ??
  getString(getProp(value, "additionalProperties"), "$ref")

/**
 * The definition of a field's type: the target of a reference field (or of its `items` reference), the message or
 * enum of a ProtoAPI field (also of a repeated item or a map value); undefined for an inline or scalar type.
 */
export const typeOf = (field: ModelNode): ModelNode | undefined => {
  const found = internals(field)
  if (found === undefined) return undefined
  const { store, node } = found
  if (node.target !== null) return node.target
  if (node.family === "protoapi") {
    const ref = protoTypeRef(node.value)
    return ref === undefined ? undefined : store.first(store.resolve(ref, undefined)?.value)
  }
  return store.childOf(node, getProp(node.value, "items"))?.target ?? undefined
}
