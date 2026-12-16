// The nullable type message (`nullableMessage`): a type error of a schema with `nullable: true` ends with `,null`, so
// the message names every type the schema allows.

import { fromPointer, isPlainObject } from "../core/base.ts"
import type { ValidationError } from "../core/types.ts"

/** The schema object an error's `schemaPath` points into (plain objects only). */
const schemaAt = (schema: unknown, schemaPath: string): unknown => {
  const path = fromPointer(schemaPath)
  let value = schema
  for (const segment of path.slice(0, -1)) {
    if (!isPlainObject(value)) return undefined
    value = value[segment]
  }
  return value
}

/**
 * Names `null` among the allowed types of `type` errors: the message of every `type` error whose schema (the object
 * its `schemaPath` points into, read from `schema`) has `nullable: true` gets `,null` appended. The errors are changed
 * in place; other errors are left as they are. The `nullableMessage` parameter applies it to every check.
 *
 * @param schema - The schema the errors were reported against (their `schemaPath` is read in it).
 * @param errors - The validation errors to change.
 */
export const rewriteNullable = (schema: unknown, errors: readonly ValidationError[]): void => {
  for (const error of errors) {
    if (error.keyword !== "type") continue
    const value = schemaAt(schema, error.schemaPath)
    if (isPlainObject(value) && value["nullable"] === true) error.message += ",null"
  }
}
