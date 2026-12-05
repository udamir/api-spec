// spectral-rulesets' `asyncApiDocumentSchema`: the document validated against the AsyncAPI schema of its version
// (resolved: `$ref` errors dropped; unresolved: only `$ref` errors, reworded). The schemas come from the caller; one
// validator serves every document (Spectral compiles the schema again for each document inventory).

import { getProp, isObject, itemAt, type Format, type FunctionResult, type RuleFunction } from "@fast-lint/core"
import { SchemaValidator, type AjvError } from "@fast-lint/validator"
import { validateWith } from "../core/schema.ts"
import { ANY_INPUT, checked, defineFunction } from "../define/define.ts"
import { mapResults } from "../results.ts"
import { copyOfSchema, selectAsyncApiSchema, withoutMetaSchemas, type AsyncApiSpecs } from "./specs.ts"

const AAS3_VERSION_PATTERN = "^3\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$"

const ignored = (error: AjvError): boolean =>
  error.keyword === "oneOf" || (error.keyword === "required" && error.params["missingProperty"] === "$ref")

/** Spectral's `prepareResults` of the resolved check: precise additionalProperties paths, fewer duplicates. */
export const prepareAsyncApiResults = (errors: AjvError[]): void => {
  precise(errors)
  deduplicate(errors)
}

const precise = (errors: AjvError[]): void => {
  for (let i = 0; i < errors.length; i++) {
    const error = itemAt(errors, i)
    if (error.keyword === "additionalProperties")
      error.instancePath = `${error.instancePath}/${String(error.params["additionalProperty"])}`
    else if (error.keyword === "required" && error.params["missingProperty"] === "$ref") errors.splice(i--, 1)
  }
}

const deduplicate = (errors: AjvError[]): void => {
  for (let i = 0; i < errors.length; i++) {
    const error = itemAt(errors, i)
    if (i + 1 < errors.length && itemAt(errors, i + 1).instancePath === error.instancePath) errors.splice(1 + i--, 1)
    else if (i > 0 && ignored(error) && itemAt(errors, i - 1).instancePath.startsWith(error.instancePath))
      errors.splice(i--, 1)
  }
}

const REF_ERROR = 'Property "$ref" is not expected to be here'

const filterRefErrors = (results: FunctionResult[], resolved: boolean): FunctionResult[] =>
  resolved
    ? results.filter((result) => result.message !== REF_ERROR)
    : results
        .filter((result) => result.message === REF_ERROR)
        .map((result) => ({ ...result, message: "Referencing in this place is not allowed" }))

/** Sets `value` at `path` inside a JSON copy, when every step exists. */
const setAt = (root: unknown, path: readonly string[], value: unknown): void => {
  let node = root
  for (const key of path.slice(0, -1)) node = getProp(node, key)
  if (isObject(node)) Reflect.set(node, itemAt(path, path.length - 1), value)
}

/** Fields that 3.x documents fill with references accept the resolved objects. */
const prepareV3Resolved = (copy: Record<string, unknown>, version: string): void => {
  const definition = (name: string): string => `http://asyncapi.com/definitions/${version}/${name}.json`
  const definitions = copy["definitions"]
  setAt(definitions, [definition("channel"), "properties", "servers", "items", "$ref"], definition("server"))
  for (const name of ["operation", "operationReply"]) {
    setAt(definitions, [definition(name), "properties", "channel", "$ref"], definition("channel"))
    setAt(definitions, [definition(name), "properties", "messages", "items", "$ref"], definition("messageObject"))
  }
}

const serialize = (specs: AsyncApiSpecs, version: string, key: string, fallback: boolean): Record<string, unknown> => {
  const copy = copyOfSchema(specs, version)
  withoutMetaSchemas(copy["definitions"])
  copy["$id"] = String(copy["$id"]).replace("asyncapi.json", `asyncapi-${key}.json`)
  const asyncapi = getProp(getProp(copy, "properties"), "asyncapi")
  if (fallback && isObject(asyncapi)) {
    Reflect.deleteProperty(asyncapi, "const")
    Reflect.set(asyncapi, "pattern", AAS3_VERSION_PATTERN)
  }
  return copy
}

/** Spectral's `asyncApiDocumentSchema` over `@asyncapi/specs`' `schemas`. */
export const createAsyncApiDocumentSchema = (specs: AsyncApiSpecs): RuleFunction => {
  const serialized = new Map<string, Record<string, unknown>>()
  const validator = new SchemaValidator()
  const schemaFor = (formats: ReadonlySet<Format>, resolved: boolean): object | undefined => {
    const selection = selectAsyncApiSchema(specs, formats)
    if (selection === undefined) return undefined
    const key = `${resolved ? "resolved" : "unresolved"}${selection.fallback ? "-fallback" : ""}`
    const cacheKey = `${selection.version}-${key}`
    let schema = serialized.get(cacheKey)
    if (schema === undefined) {
      schema = serialize(specs, selection.version, key, selection.fallback)
      if (resolved && selection.version.startsWith("3.")) prepareV3Resolved(schema, selection.version)
      serialized.set(cacheKey, schema)
    }
    return schema
  }
  return defineFunction(
    {
      name: "",
      input: ANY_INPUT,
      options: checked<{ readonly resolved: boolean }>({
        type: "object",
        properties: { resolved: { type: "boolean" } },
        required: ["resolved"],
      }),
    },
    (target, { resolved }, context) => {
      const formats = context.document.formats
      const schema = formats === null || formats === undefined ? undefined : schemaFor(formats, resolved)
      if (schema === undefined) return undefined
      const options = resolved
        ? { schema, allErrors: true, prepareResults: prepareAsyncApiResults }
        : { schema, allErrors: true }
      return mapResults(validateWith(validator, target, options, context), (results) =>
        filterRefErrors(results, resolved),
      )
    },
  )
}
