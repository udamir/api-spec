// Ajv 8 with `allErrors` and ajv-errors, interpreted for the schema subset of Spectral's function schemas: the same
// error objects in the same order (keyword groups, the type error's position, anyOf/oneOf resets, errorMessage).

import { isObject } from "../../../core/index.ts"
import {
  alwaysValid,
  codePoints,
  formatValid,
  inEnum,
  isAdditional,
  isType,
  member,
  patternOf,
  step,
  typeFirst,
  typesOf,
  usesGroup,
} from "./keywords.ts"
import type { LiteError, LiteNode, LiteSchema } from "./types.ts"

interface Run {
  errors: LiteError[]
  readonly used: Set<LiteError>
}

/** Where the validation is: the shared error list, the instance path and the schema path (Ajv's errSchemaPath). */
interface Cx {
  readonly run: Run
  readonly path: string
  readonly schemaPath: string
}

const push = (cx: Cx, keyword: string, params: Record<string, unknown>, message: string): void => {
  const schemaPath = `${cx.schemaPath}/${keyword}`
  cx.run.errors.push({ keyword, instancePath: cx.path, schemaPath, params, message })
}

const at = (cx: Cx, path: string, schemaPath: string): Cx => ({ run: cx.run, path, schemaPath })

/** All errors of `data` against `node`; empty when valid. */
export const liteErrors = (node: LiteNode, data: unknown): LiteError[] => {
  const run: Run = { errors: [], used: new Set() }
  validate(node, data, { run, path: "", schemaPath: "#" })
  return run.errors
}

const typeError = (cx: Cx, schema: LiteSchema): void =>
  push(cx, "type", { type: schema.type }, `must be ${String(schema.type)}`)

const validate = (node: LiteNode, data: unknown, cx: Cx): void => {
  if (node === false) push(cx, "false schema", {}, "boolean schema is false")
  if (typeof node === "boolean") return
  const types = typesOf(node)
  const first = typeFirst(node, types)
  if (first && !types.some((type) => isType(type, data))) typeError(cx, node)
  untyped(node, data, cx)
  const deferred = first || types.length !== 1 ? undefined : types[0]
  groups(node, data, cx, deferred)
  if (node.errorMessage !== undefined && cx.run.errors.length > 0) errorMessage(node.errorMessage, cx)
}

const untyped = (schema: LiteSchema, data: unknown, cx: Cx): void => {
  if (schema.enum !== undefined && !inEnum(schema.enum, data))
    push(cx, "enum", { allowedValues: schema.enum }, "must be equal to one of the allowed values")
  if (schema.anyOf !== undefined) anyOf(schema.anyOf, data, cx)
  if (schema.oneOf !== undefined) oneOf(schema.oneOf, data, cx)
}

const branch = (node: LiteNode, data: unknown, cx: Cx): boolean => {
  const before = cx.run.errors.length
  validate(node, data, cx)
  return cx.run.errors.length === before
}

const anyOf = (branches: readonly LiteNode[], data: unknown, cx: Cx): void => {
  if (branches.some(alwaysValid)) return
  const start = cx.run.errors.length
  const valid = branches.some((node, i) => branch(node, data, at(cx, cx.path, `${cx.schemaPath}/anyOf/${i}`)))
  if (valid) cx.run.errors.length = start
  else push(cx, "anyOf", {}, "must match a schema in anyOf")
}

/** Ajv's oneOf code nests every later branch in the `else` of the previous check: it stops at a second match. */
const oneOf = (branches: readonly LiteNode[], data: unknown, cx: Cx): void => {
  const start = cx.run.errors.length
  let passing: unknown = null
  let valid = false
  for (const [i, node] of branches.entries()) {
    const ok = branch(node, data, at(cx, cx.path, `${cx.schemaPath}/oneOf/${i}`))
    if (ok && valid) {
      valid = false
      passing = [passing, i]
      break
    }
    if (ok) {
      valid = true
      passing = i
    }
  }
  if (valid) cx.run.errors.length = start
  else push(cx, "oneOf", { passingSchemas: passing }, "must match exactly one schema in oneOf")
}

/** Ajv's type groups: keywords for data of the type, else the type error deferred to the schema's only type. */
const groups = (schema: LiteSchema, data: unknown, cx: Cx, deferred: string | undefined): void => {
  const mismatch = (group: string): void => {
    if (deferred === group) typeError(cx, schema)
  }
  if (usesGroup(schema, "string")) {
    if (typeof data === "string") stringKeywords(schema, data, cx)
    else mismatch("string")
  }
  if (usesGroup(schema, "array")) {
    if (Array.isArray(data)) arrayKeywords(schema, data, cx)
    else mismatch("array")
  }
  if (usesGroup(schema, "object")) {
    if (isObject(data)) objectKeywords(schema, data, cx)
    else mismatch("object")
  }
}

const stringKeywords = (schema: LiteSchema, text: string, cx: Cx): void => {
  const length = codePoints(text)
  if (schema.maxLength !== undefined && length > schema.maxLength)
    push(cx, "maxLength", { limit: schema.maxLength }, `must NOT have more than ${schema.maxLength} characters`)
  if (schema.minLength !== undefined && length < schema.minLength)
    push(cx, "minLength", { limit: schema.minLength }, `must NOT have fewer than ${schema.minLength} characters`)
  if (schema.format !== undefined && !formatValid(schema.format, text))
    push(cx, "format", { format: schema.format }, `must match format "${schema.format}"`)
}

const arrayKeywords = (schema: LiteSchema, list: readonly unknown[], cx: Cx): void => {
  if (schema.minItems !== undefined && list.length < schema.minItems)
    push(cx, "minItems", { limit: schema.minItems }, `must NOT have fewer than ${schema.minItems} items`)
  const items = schema.items
  if (items === undefined) return
  const schemaPath = `${cx.schemaPath}/items`
  list.forEach((item, i) => validate(items, item, at(cx, step(cx.path, i), schemaPath)))
}

const objectKeywords = (schema: LiteSchema, object: object, cx: Cx): void => {
  const keys = Object.keys(object)
  const min = schema.minProperties
  if (min !== undefined && keys.length < min)
    push(cx, "minProperties", { limit: min }, `must NOT have fewer than ${min} properties`)
  for (const name of schema.required ?? [])
    if (member(object, name) === undefined)
      push(cx, "required", { missingProperty: name }, `must have required property '${name}'`)
  additional(schema, object, keys, cx)
  for (const [name, node] of Object.entries(schema.properties ?? {})) {
    const value = member(object, name)
    if (value !== undefined) validate(node, value, at(cx, step(cx.path, name), `${cx.schemaPath}/properties/${name}`))
  }
  patterns(schema, object, keys, cx)
}

const patterns = (schema: LiteSchema, object: object, keys: readonly string[], cx: Cx): void => {
  for (const [pattern, node] of Object.entries(schema.patternProperties ?? {})) {
    if (alwaysValid(node)) continue
    const schemaPath = `${cx.schemaPath}/patternProperties/${pattern}`
    for (const key of keys)
      if (patternOf(pattern).test(key)) validate(node, member(object, key), at(cx, step(cx.path, key), schemaPath))
  }
}

const additional = (schema: LiteSchema, object: object, keys: readonly string[], cx: Cx): void => {
  const node = schema.additionalProperties
  if (node === undefined || node === true) return
  const schemaPath = `${cx.schemaPath}/additionalProperties`
  for (const key of keys) {
    if (!isAdditional(schema, key)) continue
    if (node === false)
      push(cx, "additionalProperties", { additionalProperty: key }, "must NOT have additional properties")
    else validate(node, member(object, key), at(cx, step(cx.path, key), schemaPath))
  }
}

/** ajv-errors: matching errors are replaced by the custom messages, appended after the remaining errors. */
const errorMessage = (messages: string | Readonly<Record<string, string>>, cx: Cx): void => {
  if (typeof messages !== "string") keywordMessages(messages, cx)
  const all = typeof messages === "string" ? messages : messages["_"]
  if (all !== undefined) allMessage(all, cx)
  cx.run.errors = cx.run.errors.filter((error) => !cx.run.used.has(error))
}

const unused = (error: LiteError, cx: Cx): boolean => error.keyword !== "errorMessage" && !cx.run.used.has(error)

const ownKeywordError = (error: LiteError, cx: Cx): boolean =>
  unused(error, cx) &&
  error.instancePath === cx.path &&
  error.schemaPath.startsWith(cx.schemaPath) &&
  /^\/[^/]*$/.test(error.schemaPath.slice(cx.schemaPath.length))

const keywordMessages = (messages: Readonly<Record<string, string>>, cx: Cx): void => {
  const buckets = new Map<string, LiteError[]>()
  for (const error of cx.run.errors) {
    if (!ownKeywordError(error, cx) || !Object.hasOwn(messages, error.keyword)) continue
    buckets.set(error.keyword, [...(buckets.get(error.keyword) ?? []), error])
    cx.run.used.add(error)
  }
  for (const [keyword, message] of Object.entries(messages)) {
    const errors = buckets.get(keyword)
    if (errors !== undefined) push(cx, "errorMessage", { errors }, message)
  }
}

const below = (error: LiteError, cx: Cx): boolean =>
  error.instancePath === cx.path ||
  (error.instancePath.startsWith(cx.path) && error.instancePath[cx.path.length] === "/")

const allMessage = (message: string, cx: Cx): void => {
  const errors = cx.run.errors.filter(
    (error) =>
      unused(error, cx) &&
      below(error, cx) &&
      error.schemaPath.startsWith(cx.schemaPath) &&
      error.schemaPath[cx.schemaPath.length] === "/",
  )
  for (const error of errors) cx.run.used.add(error)
  if (errors.length > 0) push(cx, "errorMessage", { errors }, message)
}
