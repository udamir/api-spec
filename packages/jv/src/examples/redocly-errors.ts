// Redocly's example problems (Redocly CLI 2.87.0 `rules/ajv.ts` `beatifyErrorMessage`, `rules/utils.ts`
// `validateExample`, MIT): Ajv's errors with Redocly's wording and places, and the errors its Ajv fork adds for a
// `readOnly` property in a request example and a `writeOnly` property in a response example.

import { isObjectLike, isPlainObject, type JsonPath } from "../base.ts"
import type { AjvError, Scope } from "../types.ts"
import { isRef, resolveRef, templateText } from "./json.ts"
import type { Suggestion } from "./types.ts"

/** A problem below the example value. */
export interface ExampleProblem {
  /** The path of the offending member below the value. */
  readonly path: JsonPath
  /** Redocly's message. */
  readonly message: string
  /** Report at the key (Redocly's `reportOnKey` for unexpected members). */
  readonly onKey: boolean
  /** Redocly's `suggest`: the allowed values of an `enum` error. */
  readonly suggest?: readonly Suggestion[]
}

/** A JSON value as a suggestion: scalars as they are, anything else as its JSON text. */
const suggestion = (value: unknown): Suggestion => {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean")
    return value
  return JSON.stringify(value)
}

const decode = (segment: string): string => segment.replaceAll("~1", "/").replaceAll("~0", "~")

const segmentsOf = (pointer: string): string[] => (pointer === "" ? [] : pointer.slice(1).split("/").map(decode))

const escape = (segment: string): string => segment.replaceAll("~", "~0").replaceAll("/", "~1")

/** The allowed values of an `enum` error. */
const enumValues = (error: AjvError): readonly unknown[] | undefined => {
  const allowed: unknown = error.params["allowedValues"]
  return error.keyword === "enum" && Array.isArray(allowed) ? allowed : undefined
}

/** Ajv's message with Redocly's additions: an enum's values, `type`, the property's name. */
const messageOf = (error: AjvError, values: readonly unknown[] | undefined): string => {
  let message = error.message
  if (values !== undefined) message += ` ${values.map((value) => `"${templateText(value)}"`).join(", ")}`
  if (error.keyword === "type") message = `type ${message}`
  const relative = error.instancePath.slice(1)
  const name = relative.slice(relative.lastIndexOf("/") + 1)
  return name === "" ? message : `\`${name}\` property ${message}`
}

/** One Ajv error as Redocly reports it (an enum's values as its suggestions). */
export const redoclyProblem = (error: AjvError): ExampleProblem => {
  const values = enumValues(error)
  const message = messageOf(error, values)
  const extra = error.keyword === "additionalProperties" || error.keyword === "unevaluatedProperties"
  if (!extra) {
    const place = { path: segmentsOf(error.instancePath), message, onKey: false }
    return values === undefined ? place : { ...place, suggest: values.map(suggestion) }
  }
  const property = String(error.params["additionalProperty"] ?? error.params["unevaluatedProperty"])
  return {
    path: segmentsOf(`${error.instancePath}/${escape(property)}`),
    message: `${message} \`${property}\``,
    onKey: true,
  }
}

const MAX_DEPTH = 64

/** The targets of reference texts, per document: the walk meets the same `$ref`s at every example. */
const targets = new WeakMap<object, Map<string, unknown>>()

/** `resolveRef(root, value).value`, a reference text's target looked up once per document. */
const targetOf = (root: unknown, value: unknown): unknown => {
  if (!isRef(value) || !isObjectLike(root)) return resolveRef(root, value).value
  let known = targets.get(root)
  if (known === undefined) {
    known = new Map()
    targets.set(root, known)
  }
  const ref = String(value["$ref"])
  if (known.has(ref)) return known.get(ref)
  const target = resolveRef(root, value).value
  known.set(ref, target)
  return target
}

interface Walk {
  readonly root: unknown
  readonly member: "readOnly" | "writeOnly"
  readonly context: string
  readonly problems: ExampleProblem[]
}

/** The schemas that describe a property of an object: `properties` of the schema and of its `allOf` branches. */
const propertySchemas = (walk: Walk, schema: unknown, name: string, depth: number): unknown[] => {
  const resolved = targetOf(walk.root, schema)
  if (!isPlainObject(resolved) || depth > MAX_DEPTH) return []
  const found: unknown[] = []
  const properties = resolved["properties"]
  if (isPlainObject(properties) && Object.hasOwn(properties, name)) found.push(properties[name])
  const allOf = resolved["allOf"]
  if (Array.isArray(allOf)) for (const branch of allOf) found.push(...propertySchemas(walk, branch, name, depth + 1))
  return found
}

/** A value below the example and the schema that describes it. */
interface Place {
  readonly schema: unknown
  readonly value: unknown
  readonly path: JsonPath
  readonly depth: number
}

const visit = (walk: Walk, { schema, value, path, depth }: Place): void => {
  if (depth > MAX_DEPTH) return
  if (Array.isArray(value)) {
    const items = getItems(walk.root, schema)
    value.forEach((item: unknown, index) =>
      visit(walk, { schema: items, value: item, path: [...path, String(index)], depth: depth + 1 }),
    )
    return
  }
  if (!isPlainObject(value)) return
  for (const [name, member] of Object.entries(value)) {
    const schemas = propertySchemas(walk, schema, name, depth)
    const flagged = schemas.some((item) => {
      const resolved = targetOf(walk.root, item)
      return isPlainObject(resolved) && resolved[walk.member] === true
    })
    if (flagged)
      walk.problems.push({
        path: [...path, name],
        message: `\`${name}\` property must NOT be present in ${walk.context} context`,
        onKey: false,
      })
    for (const item of schemas) visit(walk, { schema: item, value: member, path: [...path, name], depth: depth + 1 })
  }
}

const getItems = (root: unknown, schema: unknown): unknown => {
  const resolved = targetOf(root, schema)
  return isPlainObject(resolved) ? resolved["items"] : undefined
}

/** The problems of `readOnly` members in request examples and `writeOnly` members in response examples. */
export const contextProblems = (root: unknown, schema: unknown, value: unknown, scope: Scope): ExampleProblem[] => {
  if (scope === null) return []
  const walk: Walk = {
    root,
    member: scope === "request" ? "readOnly" : "writeOnly",
    context: scope,
    problems: [],
  }
  visit(walk, { schema, value, path: [], depth: 0 })
  return walk.problems
}
