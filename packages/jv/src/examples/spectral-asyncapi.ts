// Reproduces the results of spectral-rulesets 1.23.1's AsyncAPI example functions (`asyncApi2MessageExamplesValidation`,
// `asyncApiSchemaValidation`) and the example loop of @asyncapi/parser 3.6.6's `asyncapi2-message-examples-custom-format`
// rule; written from their observed output and the tests. Each value goes through Spectral's `schema` function with
// `allErrors`; members are read as JavaScript reads them. `asyncApiSchemaValidation` validates string values without
// reporting them.

import { isObjectLike, type JsonPath } from "../base.ts"
import type { SchemaResult } from "../types.ts"
import { read } from "./json.ts"
import { allErrorsResults, type SpectralHost } from "./spectral-schema.ts"

/** `value[key]` as JavaScript evaluates it on JSON data: a TypeError on `null` and `undefined`, nothing on scalars. */
const member = (value: unknown, key: string): unknown => {
  if (value === null || value === undefined)
    throw new TypeError(`Cannot read properties of ${String(value)} (reading '${key}')`)
  return isObjectLike(value) ? read(value, key) : undefined
}

const FIELDS = ["payload", "headers"] as const

/** One message example: its `payload` and `headers` against the message's schemas (members without one skipped). */
const exampleResults = (message: object, example: unknown, at: JsonPath, host: SpectralHost): SchemaResult[] => {
  const results: SchemaResult[] = []
  for (const field of FIELDS) {
    const value = member(example, field)
    if (value === undefined) continue
    const schema = read(message, field)
    if (schema !== null && schema !== undefined) results.push(...allErrorsResults(host, value, schema, [...at, field]))
  }
  return results
}

/** `asyncApi2MessageExamplesValidation`: undefined without examples, nothing for examples that are not a list. */
export const messageExampleResults = (
  message: object,
  path: JsonPath,
  host: SpectralHost,
): SchemaResult[] | undefined => {
  const examples = read(message, "examples")
  if (!examples) return undefined
  if (!Array.isArray(examples)) return []
  const results: SchemaResult[] = []
  for (let index = 0; index < examples.length; index++) {
    // Spectral maps the examples first: a hole of the list stays one and fails when it is read
    if (!(index in examples)) throw new TypeError("Cannot read properties of undefined (reading 'example')")
    results.push(...exampleResults(message, examples[index], [...path, "examples", index], host))
  }
  return results
}

/** The members of a schema `asyncApiSchemaValidation` reads. */
export interface SchemaFragment {
  /** The schema's `default`. */
  readonly default?: unknown
  /** The schema's `examples`. */
  readonly examples?: readonly unknown[]
}

/**
 * One value of `asyncApiSchemaValidation`. A string value is validated (it compiles the schema, so it takes Ajv's first
 * compile and its meta-schema check), but its results are not reported.
 */
const schemaValueResults = (host: SpectralHost, value: unknown, schema: object, at: JsonPath): SchemaResult[] => {
  const results = allErrorsResults(host, value, schema, at)
  return typeof value === "string" ? [] : results
}

/** `asyncApiSchemaValidation`: the schema's `default` (`must exist` when absent) or each of its `examples`. */
export const schemaExampleResults = (
  schema: SchemaFragment,
  type: "default" | "examples",
  path: JsonPath,
  host: SpectralHost,
): SchemaResult[] => {
  if (type === "default") return schemaValueResults(host, schema.default, schema, [...path, "default"])
  const examples = schema.examples ?? []
  // a list the input check let through; anything else fails as `examples.map` does
  if (!Array.isArray(examples)) throw new TypeError("(schema.examples ?? []).map is not a function")
  const results: SchemaResult[] = []
  for (let index = 0; index < examples.length; index++)
    results.push(...schemaValueResults(host, examples[index], schema, [...path, "examples", index]))
  return results
}

/** parser-js's loop: each example's defined `payload` against the parsed payload schema (none: nothing to check). */
export const payloadExampleResults = (
  examples: readonly unknown[],
  schema: unknown,
  path: JsonPath,
  host: SpectralHost,
): SchemaResult[] => {
  const results: SchemaResult[] = []
  for (let index = 0; index < examples.length; index++) {
    // the loop visits the list's entries only (a hole is not one)
    if (!(index in examples)) continue
    const payload = member(examples[index], "payload")
    if (payload !== undefined && schema !== undefined)
      results.push(...allErrorsResults(host, payload, schema, [...path, "examples", index, "payload"]))
  }
  return results
}
