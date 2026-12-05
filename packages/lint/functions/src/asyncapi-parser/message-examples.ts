// parser-js's `asyncapi2-message-examples-custom-format` function (asyncapi/parser-js
// `packages/parser/src/ruleset/v2/functions/messageExamples-spectral-rule-v2.ts`, Apache-2.0, Copyright 2016-2025
// AsyncAPI Initiative): the examples of a message with an explicit `schemaFormat` validated against its payload,
// parsed by the schema parser of that format (Avro as @asyncapi/avro-schema-parser converts it; AsyncAPI and
// formats without a parser as written, as parser-js's registry gives them).

import { getProp, isObject, type FunctionContext, type FunctionResult } from "@aspec/lint-core"
import { OPTION_SCHEMAS } from "../core/option-schemas.ts"
import { schemaResults } from "../core/schema.ts"
import { checked, defineFunction, invalidOptions } from "../define/define.ts"
import { AVRO_FORMATS, avroToJsonSchema, read, text } from "./avro.ts"

/** parser-js's `getSemver` reads every part of the version: a version without three parts throws. */
const assertSemver = (version: unknown): void => {
  if (typeof version !== "string") {
    if (version === null || version === undefined)
      throw new TypeError(`Cannot read properties of ${String(version)} (reading 'split')`)
    throw new TypeError("version.split is not a function")
  }
  if (version.split(".").length < 3) throw new TypeError("Cannot read properties of undefined (reading 'split')")
}

/** `getSchemaFormat`: the written format, else the default of the document's version. */
const schemaFormatOf = (written: unknown, version: unknown): string =>
  typeof written === "string" ? written : `application/vnd.aai.asyncapi;version=${text(version)}`

interface Parsed {
  readonly schema?: unknown
  readonly errors: FunctionResult[]
}

/** `parseExampleSchema`: the payload as its format's parser gives it, or the error the parser threw. */
const parsePayload = (payload: unknown, format: string, path: FunctionContext["path"]): Parsed => {
  try {
    return { schema: AVRO_FORMATS.has(format) ? avroToJsonSchema(payload) : payload, errors: [] }
  } catch (error) {
    /* v8 ignore next -- the Avro conversion throws only JavaScript's TypeErrors */
    const { name, message } = error instanceof Error ? error : new Error(String(error))
    // parser-js appends the error's stack, which names its own files; fast-lint leaves it out.
    const report = `Error thrown during schema validation. Name: ${name}, message: ${message}`
    return { errors: [{ message: report, path: [...path, "payload"] }] }
  }
}

/** Spectral's `schema` function with `allErrors`, as parser-js calls it (its options validated first). */
const validate = (value: unknown, schema: unknown, context: FunctionContext): FunctionResult[] => {
  if (!isObject(schema)) throw invalidOptions("schema", OPTION_SCHEMAS.schema, { allErrors: true, schema })
  return schemaResults(value, { allErrors: true, schema }, context)
}

export const asyncApiParserMessageExamples = defineFunction(
  {
    name: "",
    input: checked<object>({ type: "object", properties: { name: { type: "string" }, summary: { type: "string" } } }),
    options: null,
  },
  (target, _options, context) => {
    const examples = getProp(target, "examples")
    const payload = getProp(target, "payload")
    if (!examples || !payload) return undefined
    const version = read(context.document.data, "asyncapi")
    const format = schemaFormatOf(getProp(target, "schemaFormat"), version)
    assertSemver(version)
    const parsed = parsePayload(payload, format, context.path)
    const results = [...parsed.errors]
    if (!Array.isArray(examples)) return results
    examples.forEach((example: unknown, index) => {
      const value = read(example, "payload")
      if (value === undefined || parsed.schema === undefined) return
      const path = [...context.path, "examples", index, "payload"]
      for (const result of validate(value, parsed.schema, { ...context, path })) results.push(result)
    })
    return results
  },
)
