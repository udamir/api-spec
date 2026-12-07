// parser-js's `asyncapi2-message-examples-custom-format` function (asyncapi/parser-js
// `packages/parser/src/ruleset/v2/functions/messageExamples-spectral-rule-v2.ts`, Apache-2.0, Copyright 2016-2025
// AsyncAPI Initiative): the examples of a message with an explicit `schemaFormat` validated against its payload,
// parsed by the schema parser of that format (Avro as @asyncapi/avro-schema-parser converts it; AsyncAPI and
// formats without a parser as written, as parser-js's registry gives them).

import { getProp, type FunctionContext, type FunctionResult } from "../../core/index.ts"
import { payloadExampleResults } from "@api-spec/jv/internal"
import { checked, defineFunction } from "../spectral/define/define.ts"
import { spectralHost } from "../spectral/oas/oas-schema.ts"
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
    if (!Array.isArray(examples)) return parsed.errors
    return [...parsed.errors, ...payloadExampleResults(examples, parsed.schema, context.path, spectralHost(context))]
  },
)
