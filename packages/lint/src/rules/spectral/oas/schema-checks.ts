// spectral-rulesets' `oasDiscriminator`, `typedEnum` and `refSiblings`.

import type { Format, FunctionResult, JsonPath } from "../../../core/index.ts"
import { oas2, oas3_0 } from "../../../model/index.ts"
import { ANY_INPUT, checked, defineFunction, PATH_INDEPENDENT } from "../define/define.ts"
import { printValue } from "../print.ts"
import { isObjectLoose, read } from "./operations.ts"

export const oasDiscriminator = defineFunction(
  {
    name: "oasDiscriminator",
    input: checked<{ readonly discriminator: string }>({
      type: "object",
      properties: { discriminator: { type: "string" } },
      required: ["discriminator"],
    }),
    options: null,
  },
  (schema, _options, { path }) => {
    const name = schema.discriminator
    const results: FunctionResult[] = []
    const properties = read(schema, "properties")
    if (!isObjectLoose(properties) || !Object.keys(properties).includes(name))
      results.push({
        message: "The discriminator property must be defined in this schema.",
        path: [...path, "properties"],
      })
    const required = read(schema, "required")
    if (!Array.isArray(required) || !required.includes(name))
      results.push({
        message: "The discriminator property must be in the required property list.",
        path: [...path, "required"],
      })
    return results
  },
)

interface TypedEnumInput {
  readonly enum: readonly unknown[]
  readonly type: string | readonly string[]
}

/** The JSON type of an enum value (`integer` only when the schema allows integers). */
const dataType = (value: unknown, checkForInteger: boolean): string => {
  if (typeof value === "number") return checkForInteger && Number.isInteger(value) ? "integer" : "number"
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  return typeof value
}

const typesOf = (
  input: TypedEnumInput,
  formats: ReadonlySet<Format> | null | undefined,
): string | readonly string[] => {
  const nullable =
    (read(input, "nullable") === true && formats?.has(oas3_0) === true) ||
    (read(input, "x-nullable") === true && formats?.has(oas2) === true)
  if (!nullable) return input.type
  return typeof input.type === "string" ? [input.type, "null"] : [...input.type, "null"]
}

export const typedEnum = defineFunction(
  {
    name: "typedEnum",
    // input, the document's formats and paths below `context.path` only: a shared schema is checked once
    memoKey: PATH_INDEPENDENT,
    input: checked<TypedEnumInput>({
      type: "object",
      properties: {
        enum: { type: "array" },
        type: { oneOf: [{ type: "array", items: { type: "string" } }, { type: "string" }] },
      },
      required: ["enum", "type"],
    }),
    options: null,
  },
  (input, _options, context) => {
    const type = typesOf(input, context.document.formats)
    const listed = (name: string): boolean => (typeof type === "string" ? type === name : type.includes(name))
    const checkForInteger = listed("integer")
    const results: FunctionResult[] = []
    input.enum.forEach((value, i) => {
      if (!listed(dataType(value, checkForInteger)))
        results.push({
          message: `Enum value ${printValue(value)} must be "${String(type)}".`,
          path: [...context.path, "enum", i],
        })
    })
    return results.length === 0 ? undefined : results
  },
)

/** The value holding the last segment of `path` in `data`, or `null`. */
const parentValue = (data: unknown, path: JsonPath): unknown => {
  if (path.length === 0) return null
  let piece = data
  for (const segment of path.slice(0, -1)) {
    if (!isObjectLoose(piece)) return null
    piece = read(piece, segment)
  }
  return piece
}

export const refSiblings = defineFunction(
  { name: "refSiblings", input: ANY_INPUT, options: null },
  (_input, _options, { document, path }) => {
    const value = parentValue(document.data, path)
    if (!isObjectLoose(value)) return undefined
    const keys = Object.keys(value)
    if (keys.length === 1) return undefined
    const parent = path.slice(0, -1)
    return keys
      .filter((key) => key !== "$ref")
      .map((key) => ({ message: "$ref must not be placed next to any other properties", path: [...parent, key] }))
  },
)
