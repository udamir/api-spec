// Members an example must not hold on its API side: a `readOnly` property in a request example, a `writeOnly` property
// in a response example (`forbidScopedMembers`). The walk follows `properties` and `allOf` branches (local `$ref`s
// resolved, each reference text once per document) and array `items`, down to a fixed depth.

import { isObjectLike, isPlainObject, type JsonPath } from "../../core/base.ts"
import type { Scope } from "../../core/types.ts"
import { isRef, resolveRef } from "../json.ts"
import type { ExampleProblem } from "../wording.ts"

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
export const scopedMemberProblems = (
  root: unknown,
  schema: unknown,
  value: unknown,
  scope: Scope,
): ExampleProblem[] => {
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
