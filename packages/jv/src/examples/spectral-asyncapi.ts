// The AsyncAPI example functions with Spectral's semantics: spectral-rulesets' `asyncApi2MessageExamplesValidation`
// (each example's `payload` and `headers` against the message's schemas, traits merged by the caller),
// `asyncApiSchemaValidation` (a schema's `default` and `examples`), and the example loop of parser-js's
// `asyncapi2-message-examples-custom-format` (payloads against the payload schema its format's parser gave).

import type { JsonPath } from "../base.ts"
import type { SchemaResult } from "../types.ts"
import { allErrorsResults, runSchema, type SpectralHost } from "./spectral-schema.ts"

/** `value[key]` as JavaScript reads it: a TypeError on `null` and `undefined`, nothing on other primitives. */
const member = (value: unknown, key: string): unknown => {
  if (value === null || value === undefined)
    throw new TypeError(`Cannot read properties of ${String(value)} (reading '${key}')`)
  const found: unknown = typeof value === "object" ? Reflect.get(value, key) : undefined
  return found
}

/** `asyncApi2MessageExamplesValidation` on a message with its traits merged; `undefined` without `examples`. */
export const messageExampleResults = (
  message: object,
  path: JsonPath,
  host: SpectralHost,
): SchemaResult[] | undefined => {
  const examples: unknown = Reflect.get(message, "examples")
  if (!examples) return undefined
  if (!Array.isArray(examples)) return []
  const results: SchemaResult[] = []
  examples.forEach((example: unknown, index) => {
    for (const field of ["payload", "headers"]) {
      const value = member(example, field)
      if (value === undefined) continue
      const schema: unknown = Reflect.get(message, field) ?? {}
      for (const result of allErrorsResults(host, value, schema, [...path, "examples", index, field]))
        results.push(result)
    }
  })
  return results
}

/** A schema object with the members `asyncApiSchemaValidation` validates. */
export interface SchemaFragment {
  /** The schema's `default`. */
  readonly default?: unknown
  /** The schema's `examples`. */
  readonly examples?: readonly unknown[]
}

/**
 * `asyncApiSchemaValidation`: the schema's `default` or each of its `examples` against the schema itself. A string
 * value's results are dropped (Spectral validates it all the same: Ajv's first compile reports a schema issue once).
 */
export const schemaExampleResults = (
  schema: SchemaFragment,
  type: "default" | "examples",
  path: JsonPath,
  host: SpectralHost,
): SchemaResult[] => {
  const items =
    type === "default"
      ? [{ path: ["default"], value: schema.default }]
      : (schema.examples ?? []).map((value, i) => ({ path: ["examples", i], value }))
  return items.flatMap((item) => {
    const call = { schema, allErrors: true }
    const results = runSchema(host, item.value, call, [...path, ...item.path]).results
    return typeof item.value === "string" ? [] : results
  })
}

/** parser-js's reading of an example member: a TypeError on `null` and `undefined`, own members of objects. */
const ownMember = (value: unknown, key: string): unknown => {
  if (value === null || value === undefined)
    throw new TypeError(`Cannot read properties of ${String(value)} (reading '${key}')`)
  return typeof value === "object" && Object.hasOwn(value, key) ? Reflect.get(value, key) : undefined
}

/**
 * parser-js's message examples: each example's `payload` against the parsed payload schema (`allErrors`); every
 * example's payload is read (a `null` example throws) also when the parser gave no schema.
 */
export const payloadExampleResults = (
  examples: readonly unknown[],
  schema: unknown,
  path: JsonPath,
  host: SpectralHost,
): SchemaResult[] => {
  const results: SchemaResult[] = []
  examples.forEach((example: unknown, index) => {
    const value = ownMember(example, "payload")
    if (value === undefined || schema === undefined) return
    for (const result of allErrorsResults(host, value, schema, [...path, "examples", index, "payload"]))
      results.push(result)
  })
  return results
}
