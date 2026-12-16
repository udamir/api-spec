// Test oracle: Ajv configured as Spectral's `schema` function configures it, and a comparison helper.

import { createRequire } from "node:module"
import { expect } from "vite-plus/test"
import { SchemaValidator, type ValidationError, type DialectName } from "../src/index.ts"

const require = createRequire(import.meta.url)
const AjvBase = require("ajv").default
const Ajv2019 = require("ajv/dist/2019").default
const Ajv2020 = require("ajv/dist/2020").default
const AjvDraft4 = require("ajv-draft-04")
const addFormats = require("ajv-formats")
const ajvErrors = require("ajv-errors")

const DRAFT_04 = "http://json-schema.org/draft-04/schema"

interface MetaCheck {
  validateSchema(schema: unknown, throwOrLogError?: boolean): boolean
  errorsText(): string
  errors?: unknown
  readonly opts: { readonly allErrors?: boolean }
}

/**
 * The default instance without Spectral's draft-04 variant: a schema declaring draft-04 is checked against the
 * standard draft-04 meta-schema of ajv-draft-04 (Spectral's draft4 instance), then compiled as Ajv compiles it.
 */
export const standardDraft04 = (target: object): void => {
  const ajv = target as MetaCheck
  const draft4 = new AjvDraft4({
    allErrors: ajv.opts.allErrors,
    meta: true,
    messages: true,
    strict: false,
    logger: false,
  }) as MetaCheck
  const own = ajv.validateSchema.bind(ajv)
  ajv.validateSchema = (schema, throwOrLogError) => {
    const declared = typeof schema === "object" && schema !== null ? (schema as Record<string, unknown>)["$schema"] : 0
    const id = typeof declared === "string" ? declared.replace(/#$/, "") : ""
    if (id !== DRAFT_04 && !id.startsWith(`${DRAFT_04}#`)) return own(schema, throwOrLogError)
    const valid = draft4.validateSchema(schema)
    ajv.errors = draft4.errors
    if (!valid && throwOrLogError === true) throw new Error(`schema is invalid: ${ajv.errorsText()}`)
    return valid
  }
}

export type Dialect = Exclude<DialectName, "auto" | "draft6">

interface AjvInstance {
  compile(schema: unknown): ((data: unknown) => boolean) & { errors?: ValidationError[] | null }
  addSchema(schema: unknown, key?: string): unknown
}

/** Spectral's Ajv instance for a dialect (spectral-functions src/schema/ajv.ts). */
export const spectralAjv = (
  dialect: DialectName,
  allErrors: boolean,
  schemas: Record<string, unknown> = {},
): AjvInstance => {
  const Ajv =
    dialect === "draft4"
      ? AjvDraft4
      : dialect === "draft2019-09"
        ? Ajv2019
        : dialect === "draft2020-12"
          ? Ajv2020
          : AjvBase
  const ajv: AjvInstance = new Ajv({
    allErrors,
    meta: true,
    messages: true,
    strict: false,
    allowUnionTypes: true,
    logger: false,
    unicodeRegExp: false,
  })
  addFormats(ajv)
  if (allErrors) ajvErrors(ajv)
  if (Ajv === AjvBase) {
    standardDraft04(ajv)
    ajv.addSchema(require("ajv/dist/refs/json-schema-draft-06.json"))
  }
  for (const [key, schema] of Object.entries(schemas)) ajv.addSchema(structuredClone(schema), key)
  return ajv
}

const norm = (errors: readonly ValidationError[] | null | undefined): string =>
  JSON.stringify(
    (errors ?? []).map((e) => ({
      i: e.instancePath,
      s: e.schemaPath,
      k: e.keyword,
      p: e.params,
      m: e.message,
      n: e.propertyName,
    })),
  )

/** Ajv's outcome: "valid", the normalized errors, or "throws <message>" ("missing" for a MissingRefError). */
export const ajvOutcome = (ajv: AjvInstance, schema: unknown, value: unknown): string => {
  let validate: ReturnType<AjvInstance["compile"]>
  try {
    validate = ajv.compile(schema)
  } catch (error) {
    return `throws ${(error as Error).constructor.name === "MissingRefError" ? "missing" : (error as Error).message}`
  }
  try {
    return validate(value) ? "valid" : norm(validate.errors)
  } catch (error) {
    return `throws ${(error as Error).message}`
  }
}

/** The interpreter's outcome in the same notation. */
export const mineOutcome = (
  validator: SchemaValidator,
  schema: unknown,
  value: unknown,
  options: { dialect: DialectName; allErrors: boolean },
): string => {
  let result: ReturnType<SchemaValidator["check"]>
  try {
    result = validator.check(schema, value, options)
  } catch (error) {
    return `throws ${(error as Error).message}`
  }
  if (result === null) return "valid"
  if (result === "skip") return "skip"
  if (!Array.isArray(result)) return `throws ${result.missing ? "missing" : result.message}`
  return norm(result)
}

export const ALL_DIALECTS: readonly Dialect[] = ["draft4", "draft7", "draft2019-09", "draft2020-12"]

const STACK_OVERFLOW = "throws Maximum call stack size exceeded"

/**
 * Endless recursion overflows the stack in both validators. Where the overflow surfaces depends on the stack left
 * when the check starts (under a loaded test run V8 has reported it as a `TypeError` raised at the stack limit), so
 * any error counts as Ajv's overflow.
 */
const stackSafe = (expected: string, actual: string): string =>
  expected === STACK_OVERFLOW && actual.startsWith("throws ") ? STACK_OVERFLOW : actual

/** Asserts Ajv's outcome for every value, dialect and allErrors setting. */
export const expectParity = (
  schema: unknown,
  values: readonly unknown[],
  dialects: readonly DialectName[] = ALL_DIALECTS,
  schemas: Record<string, unknown> = {},
): void => {
  for (const dialect of dialects) {
    for (const allErrors of [false, true]) {
      const ajv = spectralAjv(dialect, allErrors, schemas)
      const validator = new SchemaValidator({ schemas })
      for (const value of values) {
        const expected = ajvOutcome(ajv, schema, value)
        const actual = stackSafe(expected, mineOutcome(validator, schema, value, { dialect, allErrors }))
        expect({ dialect, allErrors, value, outcome: actual }).toEqual({ dialect, allErrors, value, outcome: expected })
      }
    }
  }
}
