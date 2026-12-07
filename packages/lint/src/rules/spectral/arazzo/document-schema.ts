// spectral-rulesets' `arazzoDocumentSchema`: an Arazzo 1.0 document validated against the Arazzo schema (Spectral's
// precompiled Ajv 2020 validator with allErrors and ajv-errors; natively here), errors worded as `oasDocumentSchema`
// words them. The schemas come from the caller.

import type { Format, FunctionResult, RuleFunction } from "../../../core/index.ts"
import { arazzo1_0 } from "../../../model/index.ts"
import { SchemaValidator } from "@api-spec/jv"
import { ANY_INPUT, defineFunction } from "../define/define.ts"
import { toResult } from "../oas/document-schema.ts"

/** The Arazzo document schema (spectral-rulesets' `src/arazzo/schemas`) and the schemas it references by URI. */
export interface ArazzoDocumentSchemas {
  readonly arazzo1_0: object
  /** Schemas referenced by `$id` (Stoplight's JSON Schema 2020-12 variant and its validation vocabulary). */
  readonly references?: readonly object[]
}

/** The check of a document: its results, or undefined when the formats are not Arazzo 1.0's. */
export type ArazzoDocumentCheck = (input: unknown, formats: ReadonlySet<Format>) => FunctionResult[] | undefined

/** The body of Spectral's `arazzoDocumentSchema` (the native port, stage T3, runs it on its own resolved tree). */
export const createArazzoDocumentCheck = (schemas: ArazzoDocumentSchemas): ArazzoDocumentCheck => {
  const known = Object.fromEntries(
    (schemas.references ?? []).map((schema) => [String(Reflect.get(schema, "$id")), schema]),
  )
  const validator = new SchemaValidator({ unicodeRegExp: true, schemas: known })
  const run = (input: unknown): FunctionResult[] => {
    const outcome = validator.check(schemas.arazzo1_0, input, { allErrors: true })
    if (outcome === null || outcome === "skip") return []
    if (!Array.isArray(outcome)) return [{ message: outcome.message, path: [] }]
    return outcome.filter((error) => error.keyword !== "if").map((error) => toResult(input, error))
  }
  return (input, formats) => (formats.has(arazzo1_0) ? run(input) : undefined)
}

/** Spectral's `arazzoDocumentSchema` with the given schemas. */
export const createArazzoDocumentSchema = (schemas: ArazzoDocumentSchemas): RuleFunction => {
  const check = createArazzoDocumentCheck(schemas)
  return defineFunction(
    { name: "arazzoDocumentSchema", input: ANY_INPUT, options: null },
    (input, _options, context) => {
      const formats = context.document.formats
      return formats === null || formats === undefined ? [] : check(input, formats)
    },
  )
}
