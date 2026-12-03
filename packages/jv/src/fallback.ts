// The lazy Ajv fallback for schemas the interpreter declines (see decline.ts). Ajv, its errorMessage plugin and its
// draft-04 class are imported only by `loadFallback()`, which the caller awaits once before validating such a schema;
// validation itself stays synchronous. The instances are configured as Spectral's `schema` function configures
// them, with this package's format checkers.

import type { Ajv, AnySchema, ErrorObject, Options, ValidateFunction } from "ajv"
import { errorMessage, FastLintError, isObject, itemAt } from "@fast-lint/core"
import { FORMAT_NAMES, NUMBER_FORMATS, STRING_FORMATS } from "./formats.ts"
import { INSTANCES } from "./meta-schemas.ts"
import type { AjvError, CheckResult, CompileIssue } from "./types.ts"

type AjvCore = Ajv
type AjvClass = new (options: Options) => AjvCore

interface Modules {
  readonly classes: ReadonlyMap<string, AjvClass>
  readonly errors: (ajv: AjvCore) => unknown
}

let modules: Modules | null = null
const instances = new WeakMap<object, Map<string, AjvCore>>()
const compiled = new WeakMap<FallbackTarget, Map<boolean, ValidateFunction | CompileIssue>>()

/** A schema for the fallback: the object Ajv compiles, the instance Spectral would use and who owns it. */
export interface FallbackTarget {
  readonly schema: unknown
  readonly instance: string
  readonly unicodeRegExp: boolean
  /** The validator the Ajv instances belong to (Spectral has instances per document). */
  readonly owner: object
  /** Schemas the instance knows by key (`ajv.addSchema(schema, key)`). */
  readonly known: readonly (readonly [string, unknown])[]
}

/** Imports Ajv and ajv-errors. Resolves to false when they are not installed (the fallback stays unavailable). */
export const loadFallback = async (): Promise<boolean> => {
  if (modules !== null) return true
  try {
    const [base, v2019, v2020, errors] = await Promise.all([
      import("ajv"),
      import("ajv/dist/2019.js"),
      import("ajv/dist/2020.js"),
      import("ajv-errors"),
    ])
    const classes = new Map<string, AjvClass>([
      ["auto", base.Ajv],
      ["draft2019-09", v2019.Ajv2019],
      ["draft2020-12", v2020.Ajv2020],
    ])
    const draft4 = await loadDraft4()
    if (draft4 !== null) classes.set("draft4", draft4)
    const plugin = errors.default.default
    modules = { classes, errors: (ajv) => plugin(ajv) }
    return true
  } catch {
    return false
  }
}

/** ajv-draft-04 for draft-4 schemas, when it is installed. */
const loadDraft4 = async (): Promise<AjvClass | null> => {
  try {
    return (await import("ajv-draft-04")).default.default
  } catch {
    return null
  }
}

/** True once `loadFallback()` has succeeded. */
export const fallbackLoaded = (): boolean => modules !== null

const addFormats = (ajv: AjvCore): void => {
  for (const name of FORMAT_NAMES) {
    const text = STRING_FORMATS.get(name)
    const number = NUMBER_FORMATS.get(name)
    if (text !== undefined) {
      const compare = text.compare
      ajv.addFormat(name, compare === null ? { validate: text.check } : { validate: text.check, compare })
    } else if (number !== undefined) ajv.addFormat(name, { type: "number", validate: number.check })
    else ajv.addFormat(name, true)
  }
}

const instance = (loaded: Modules, target: FallbackTarget, allErrors: boolean): AjvCore => {
  const key = `${target.instance}:${allErrors}:${target.unicodeRegExp}`
  const owned = instances.get(target.owner) ?? new Map<string, AjvCore>()
  instances.set(target.owner, owned)
  let ajv = owned.get(key)
  if (ajv !== undefined) return ajv
  const Ajv = loaded.classes.get(target.instance)
  if (Ajv === undefined) throw new FastLintError("internal", `no Ajv fallback for the ${target.instance} dialect`)
  const { unicodeRegExp } = target
  ajv = new Ajv({
    allErrors,
    meta: true,
    messages: true,
    strict: false,
    allowUnionTypes: true,
    logger: false,
    unicodeRegExp,
  })
  addFormats(ajv)
  if (allErrors) loaded.errors(ajv)
  if (target.instance === "auto")
    for (const meta of itemAt(INSTANCES, 1).metas.slice(1)) ajv.addSchema(asSchema(meta.schema))
  for (const [uri, schema] of target.known) ajv.addSchema(asSchema(schema), uri)
  owned.set(key, ajv)
  return ajv
}

/** A schema as Ajv's types want it (validated JSON objects or booleans). */
const asSchema = (value: unknown): AnySchema => (isObject(value) ? { ...value } : value === true)

const toAjvError = (error: ErrorObject): AjvError => {
  const { instancePath, schemaPath, keyword, params, message, propertyName } = error
  /* v8 ignore next -- Ajv sets the message (messages: true) */
  const text = message ?? ""
  const out: AjvError = { instancePath, schemaPath, keyword, params: { ...params }, message: text }
  if (propertyName !== undefined) out.propertyName = propertyName
  return out
}

/**
 * The interpreter already reported the meta-schema issue of the first compile; Ajv caches the schema before that
 * check, so compiling again skips it, as a later call in Spectral does.
 */
const compileAgain = (ajv: AjvCore, schema: AnySchema): ValidateFunction => {
  try {
    return ajv.compile(schema)
  } catch (error) {
    if (!errorMessage(error).startsWith("schema is invalid: ")) throw error
    return ajv.compile(schema)
  }
}

/** Spectral's `ajv.getSchema($id) ?? ajv.compile(schema)`; a `MissingRefError` is a missing reference. */
const compile = (loaded: Modules, target: FallbackTarget, allErrors: boolean): ValidateFunction | CompileIssue => {
  try {
    const ajv = instance(loaded, target, allErrors)
    const id = isObject(target.schema) ? target.schema["$id"] : undefined
    return (typeof id === "string" ? ajv.getSchema(id) : undefined) ?? compileAgain(ajv, asSchema(target.schema))
  } catch (error) {
    return { missing: isObject(error) && typeof error["missingRef"] === "string", message: errorMessage(error) }
  }
}

/** Validates a declined schema with Ajv. Throws when `loadFallback()` was not awaited. */
export const fallbackErrors = (target: FallbackTarget, value: unknown, allErrors: boolean): CheckResult => {
  if (modules === null) throw new FastLintError("internal", "await loadFallback() before validating this schema")
  const byMode = compiled.get(target) ?? new Map<boolean, ValidateFunction | CompileIssue>()
  compiled.set(target, byMode)
  let validate = byMode.get(allErrors)
  if (validate === undefined) {
    validate = compile(modules, target, allErrors)
    byMode.set(allErrors, validate)
  }
  return typeof validate === "function" ? run(validate, value) : validate
}

/** Runs Ajv's function; a stack overflow (endless dynamic references) becomes the message Spectral reports. */
const run = (validate: ValidateFunction, value: unknown): CheckResult => {
  try {
    if (validate(value)) return null
  } catch (error) {
    if (error instanceof RangeError) return { missing: false, message: error.message }
    throw error
  }
  /* v8 ignore next -- Ajv sets errors when validation fails */
  const errors = validate.errors ?? []
  return errors.map(toAjvError)
}
