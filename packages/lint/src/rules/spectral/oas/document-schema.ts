// spectral-rulesets' `oasDocumentSchema`: the document validated against the OpenAPI schema of its version (Ajv
// 2020 with allErrors and ajv-errors in Spectral; natively here), errors worded as Spectral words them. The schemas
// come from the caller.

import {
  isPlainObject,
  itemAt,
  type FunctionContext,
  type FunctionResult,
  type RuleFunction,
} from "../../../core/index.ts"
import { oas2, oas3_1, oas3_2 } from "../../../model/index.ts"
import { SchemaValidator, type AjvError } from "@api-spec/jv"
import { ANY_INPUT, defineFunction } from "../define/define.ts"
import { resolveInlineRef } from "./inline-ref.ts"
import { leven } from "./leven.ts"

/** The OpenAPI document schemas (spectral-rulesets' `src/oas/schemas`) and the schemas they reference by URI. */
export interface OasDocumentSchemas {
  readonly oas2_0: object
  readonly oas3_0: object
  readonly oas3_1: object
  readonly oas3_2: object
  /** Schemas referenced by `$id` (JSON Schema draft 4 and 2020-12 variants, the 3.1 and 3.2 dialects and meta). */
  readonly references?: readonly object[]
}

const findBestMatch = (value: string, allowed: readonly unknown[]): string | null => {
  const matches = allowed
    .filter((candidate): candidate is string => typeof candidate === "string")
    .map((candidate) => ({ value: candidate, weight: leven(value, candidate) }))
    .sort((x, y) => x.weight - y.weight)
  const best = matches[0]
  if (best === undefined) return null
  return allowed.length === 1 || best.weight < best.value.length ? best.value : null
}

const cleanAjvMessage = (property: string | null, message: string): string => {
  const cleaned = message.replace(/['"]/g, '"').replace(/NOT/g, "not")
  return property === null ? cleaned : `"${property}" property ${cleaned}`
}

const suggestion = (input: unknown, error: AjvError, allowed: readonly unknown[]): string => {
  if (!isPlainObject(input)) return ""
  const value = resolveInlineRef(input, `#${error.instancePath}`)
  const best = typeof value === "string" ? findBestMatch(value, allowed) : null
  return best === null ? "" : `. Did you mean "${best}"?`
}

/** One Ajv error as Spectral's document-schema functions word it (also `arazzoDocumentSchema`'s `processError`). */
export const toResult = (input: unknown, error: AjvError): FunctionResult => {
  const path = error.instancePath === "" ? [] : error.instancePath.slice(1).split("/")
  const property = path.length === 0 ? null : itemAt(path, path.length - 1)
  if (error.keyword === "additionalProperties") {
    const name = String(error.params["additionalProperty"])
    return { message: `Property "${name}" is not expected to be here`, path: [...path, name] }
  }
  if (error.keyword === "enum") {
    const allowed: unknown[] = []
    const values = allowed.concat(error.params["allowedValues"])
    const printed = values.map((value) => JSON.stringify(value)).join(", ")
    return {
      message: `${cleanAjvMessage(property, error.message)}: ${printed}${suggestion(input, error, values)}`,
      path,
    }
  }
  if (error.keyword === "errorMessage") return { message: error.message, path }
  return { message: cleanAjvMessage(property, error.message), path }
}

const schemaOf = (schemas: OasDocumentSchemas, formats: ReadonlySet<unknown>): object => {
  if (formats.has(oas2)) return schemas.oas2_0
  if (formats.has(oas3_2)) return schemas.oas3_2
  return formats.has(oas3_1) ? schemas.oas3_1 : schemas.oas3_0
}

/** Spectral's `oasDocumentSchema` with the given schemas. */
export const createOasDocumentSchema = (schemas: OasDocumentSchemas): RuleFunction => {
  const known = Object.fromEntries(
    (schemas.references ?? []).map((schema) => [String(Reflect.get(schema, "$id")), schema]),
  )
  const validator = new SchemaValidator({ unicodeRegExp: true, schemas: known })
  const run = (input: unknown, schema: object): FunctionResult[] => {
    const outcome = validator.check(schema, input, { allErrors: true })
    if (outcome === null || outcome === "skip") return []
    if (!Array.isArray(outcome)) return [{ message: outcome.message, path: [] }]
    return outcome.filter((error) => error.keyword !== "if").map((error) => toResult(input, error))
  }
  return defineFunction(
    { name: "oasDocumentSchema", input: ANY_INPUT, options: null },
    (input, _options, context: FunctionContext) => {
      const formats = context.document.formats
      if (formats === null || formats === undefined) return undefined
      // The OpenAPI schemas run natively (ajv-errors' errorMessage, run-time evaluated properties): no Ajv fallback.
      return run(input, schemaOf(schemas, formats))
    },
  )
}
