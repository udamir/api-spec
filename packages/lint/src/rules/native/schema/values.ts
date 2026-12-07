// Value helpers of Redocly's schema rules (`rules/utils.ts` of Redocly CLI 2.87.0, MIT): JSON types of values and
// the template-literal rendering of a value in a message.

import { isPlainObject } from "../../../core/index.ts"

/** Redocly's `oasTypeOf`: `array`, `null`, `integer` for integral numbers, else `typeof`. */
export const oasTypeOf = (value: unknown): string => {
  if (Array.isArray(value)) return "array"
  if (value === null) return "null"
  if (Number.isInteger(value)) return "integer"
  return typeof value
}

/** Redocly's `matchesJsonSchemaType` (OpenAPI 3.0 `nullable` lets `null` match). */
export const matchesType = (value: unknown, type: unknown, nullable: boolean): boolean => {
  if (nullable && value === null) return true
  switch (type) {
    case "array":
      return Array.isArray(value)
    case "object":
      return isPlainObject(value)
    case "null":
      return value === null
    case "integer":
      return Number.isInteger(value)
    default:
      return typeof value === type
  }
}

/** A value as a JavaScript template literal prints it (`${value}`): arrays joined by commas, objects as tags. */
export const templateText = (value: unknown): string => {
  if (Array.isArray(value))
    return value.map((item: unknown) => (item === null || item === undefined ? "" : templateText(item))).join(",")
  if (typeof value === "object" && value !== null) return "[object Object]"
  return String(value)
}

/** JavaScript truthiness, as Redocly's `if (!value)` tests read it. */
export const truthy = (value: unknown): boolean => Boolean(value)

export const REDOCLY_DOCS = "https://redocly.com/docs/cli/rules"
