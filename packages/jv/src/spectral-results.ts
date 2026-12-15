// Reproduces the behaviour of Spectral's wording on top of better-ajv-errors: the `schema` function's results
// (suggestion joined, array items named "Item at index N", unmatched oneOf/anyOf noted, error paths appended to the
// target path), the plain variant of `asyncApiPayloadValidation`, and oasSchema's `rewriteNullable`.

import { fromPointer, isPlainObject, type Segment } from "./base.ts"
import { betterAjvErrors } from "./better-errors.ts"
import type { AjvError, SchemaResult } from "./types.ts"

const INDEX = /^\d+$/

/** Spectral's note: an array item's `"N" property` is `Item at index N`. */
export const describeArrayItem = (message: string, errorPath: string): string => {
  const index = errorPath.slice(errorPath.lastIndexOf("/") + 1)
  if (!INDEX.test(index)) return message
  const typePrefix = `"${index}" property type`
  if (message.startsWith(typePrefix)) return `Item at index ${index}${message.slice(typePrefix.length)}`
  const prefix = `"${index}" property`
  return message.startsWith(prefix) ? `Item at index ${index}${message.slice(prefix.length)}` : message
}

/** instancePath → keyword of `oneOf`/`anyOf` errors where no branch matched. */
export const unmatchedCombinators = (errors: readonly AjvError[]): Map<string, string> => {
  const unmatched = new Map<string, string>()
  for (const { keyword, instancePath, params } of errors)
    if ((keyword === "oneOf" || keyword === "anyOf") && !Array.isArray(params["passingSchemas"]))
      unmatched.set(instancePath, keyword)
  return unmatched
}

/** Spectral's note after an unmatched `oneOf`/`anyOf`. */
export const describeCombinator = (message: string, keyword: string | undefined): string =>
  keyword !== undefined && message.endsWith(` in ${keyword}`)
    ? `${message}. None of the schemas matched, see the other errors reported for this value`
    : message

const joinPath = (path: readonly Segment[], errorPath: string): Segment[] =>
  errorPath === "" ? [...path] : [...path, ...errorPath.replace(/^\//, "").split("/")]

/** Spectral's `schema` function results for Ajv errors of `value` at `path`. */
export const schemaResults = (
  errors: readonly AjvError[],
  path: readonly Segment[],
  value: unknown,
): SchemaResult[] => {
  const unmatched = unmatchedCombinators(errors)
  return betterAjvErrors(errors, path, value).map(({ suggestion, error, path: errorPath }) => ({
    message: describeCombinator(
      describeArrayItem(suggestion === undefined ? error : `${error}. ${suggestion}`, errorPath),
      unmatched.get(errorPath),
    ),
    path: joinPath(path, errorPath),
  }))
}

/** better-ajv-errors results as `asyncApiPayloadValidation` words them (no item or combinator notes). */
export const plainResults = (errors: readonly AjvError[], path: readonly Segment[], value: unknown): SchemaResult[] =>
  betterAjvErrors(errors, path, value).map(({ suggestion, error, path: errorPath }) => ({
    message: suggestion === undefined ? error : `${error}. ${suggestion}`,
    path: joinPath(path, errorPath),
  }))

/** oasSchema's `getSchemaProperty`: the schema object an error's `schemaPath` points into (plain objects only). */
const schemaAt = (schema: unknown, schemaPath: string): unknown => {
  const path = fromPointer(schemaPath)
  let value = schema
  for (const segment of path.slice(0, -1)) {
    if (!isPlainObject(value)) return undefined
    value = value[segment]
  }
  return value
}

/** oasSchema's `rewriteNullable`: type errors of schemas with `nullable: true` end with `,null`. */
export const rewriteNullable = (schema: unknown, errors: readonly AjvError[]): void => {
  for (const error of errors) {
    if (error.keyword !== "type") continue
    const value = schemaAt(schema, error.schemaPath)
    if (isPlainObject(value) && value["nullable"] === true) error.message += ",null"
  }
}
