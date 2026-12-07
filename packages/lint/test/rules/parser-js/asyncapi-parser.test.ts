// parser-js's rule functions and @asyncapi/avro-schema-parser's `avroToJsonSchema`: expectations computed by the
// original code (asyncapi/parser-js commit 0541953); the rule scenarios are in packages/rulesets/test/parser-js.test.ts.

import type { FunctionContext } from "../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { spectralContext, toContext } from "../oracle.ts"
import { text } from "../../../src/rules/parser-js/avro.ts"
import {
  asyncApiParserCheckId,
  asyncApiParserFunctions,
  asyncApiParserMessageExamples,
  asyncApiParserOperationMessagesUnambiguity,
  asyncApiParserUnusedSecuritySchemes,
  AVRO_FORMATS,
  avroToJsonSchema,
} from "../../../src/rules/parser-js/index.ts"

const BYTES = "^[\u0000-ÿ]*$"
const INT = { type: "integer", minimum: -2147483648, maximum: 2147483647 }

const RECORD = {
  type: "record",
  name: "Rec",
  namespace: "ns",
  doc: "A record",
  fields: [
    { name: "i", type: "int", example: "7", minimum: 0, multipleOf: 0 },
    { name: "l", type: { type: "long", default: 5 } },
    {
      name: "s",
      type: ["null", { type: "string", logicalType: "uuid", minLength: -1, maxLength: 3, pattern: "^a" }],
      default: null,
      doc: "str",
    },
    { name: "b", type: "boolean", example: "true" },
    { name: "by", type: "bytes" },
    { name: "fx", type: { type: "fixed", size: 4, name: "Four" } },
    { name: "m", type: { type: "map", values: "float" } },
    { name: "a", type: { type: "array", items: "double", minItems: 1, uniqueItems: true }, minItems: 2 },
    { name: "e", type: { type: "enum", symbols: ["X", "Y"], name: "E" } },
    { name: "sub", type: { type: "record", name: "Sub", fields: [{ name: "x", type: "string", example: 3 }] } },
    { name: "again", type: "Sub" },
    { name: "self", type: "ns.Rec" },
    { name: "u", type: ["int", "null"], example: "5" },
    { name: "nn", type: ["null"] },
    { name: "ex", type: { type: "int", examples: [1] }, example: "2" },
  ],
}

const SUB = {
  type: "object",
  required: ["x"],
  properties: { x: { type: "string", examples: [3] } },
  "x-parser-schema-id": "Sub",
}

const RECORD_SCHEMA = {
  type: "object",
  required: ["i", "l", "b", "by", "fx", "m", "a", "e", "sub", "again", "self", "ex"],
  properties: {
    i: { type: "integer", minimum: 0, maximum: 2147483647, examples: [7] },
    l: { type: "integer", minimum: Math.pow(-2, 63), maximum: Math.pow(2, 63) - 1, default: 5 },
    s: {
      oneOf: [{ type: "string", format: "uuid", pattern: "^a", maxLength: 3 }, { type: "null" }],
      description: "str",
      default: null,
    },
    b: { type: "boolean", examples: [true] },
    by: { type: "string", pattern: BYTES },
    fx: { type: "string", pattern: BYTES, minLength: 4, maxLength: 4 },
    m: { type: "object", additionalProperties: { type: "number", format: "float" } },
    a: { type: "array", items: { type: "number", format: "double" }, minItems: 1, uniqueItems: true },
    e: { type: "string", enum: ["X", "Y"] },
    sub: SUB,
    again: SUB,
    self: {},
    u: { oneOf: [{ ...INT, examples: [5] }, { type: "null" }] },
    nn: { oneOf: [{ type: "null" }] },
    ex: { ...INT, examples: ["2"] },
  },
  description: "A record",
  "x-parser-schema-id": "ns.Rec",
}

describe("avroToJsonSchema", () => {
  it("converts records, primitives, unions, maps, arrays, enums and named references as parser-js does", () => {
    expect(avroToJsonSchema(RECORD)).toEqual(RECORD_SCHEMA)
    expect(avroToJsonSchema(["null", { type: "record", name: "R2", fields: [] }, "string"])).toEqual({
      oneOf: [{ type: "object", properties: {}, "x-parser-schema-id": "R2" }, { type: "string" }, { type: "null" }],
    })
    const r3 = { type: "object", properties: {}, "x-parser-schema-id": "R3", description: "again" }
    expect(
      avroToJsonSchema([
        { type: "record", name: "R3", fields: [] },
        { type: "ref", name: "R3", doc: "again" },
      ]),
    ).toEqual({ oneOf: [r3, r3] })
    expect(avroToJsonSchema({ type: "record", name: "Top", fields: [{ name: "t", type: "Top", default: 1 }] })).toEqual(
      {
        type: "object",
        properties: { t: { default: 1 } },
        "x-parser-schema-id": "Top",
      },
    )
    expect(
      avroToJsonSchema({ type: "array", items: { type: "map", values: { type: "record", name: "D", fields: [] } } }),
    ).toEqual({
      type: "array",
      items: { type: "object", additionalProperties: { type: "object", properties: {}, "x-parser-schema-id": "D" } },
    })
    const union = {
      type: "record",
      name: "Z",
      fields: [{ name: "q", type: { type: ["null", "string"], logicalType: "d" } }],
    }
    expect(avroToJsonSchema(union)).toEqual({
      type: "object",
      required: ["q"],
      properties: { q: { format: "d" } },
      "x-parser-schema-id": "Z",
    })
    expect(avroToJsonSchema([])).toEqual({ oneOf: [] })
    expect(avroToJsonSchema(5)).toEqual({})
  })

  it("throws JavaScript's errors on malformed schemas", () => {
    expect(() => avroToJsonSchema(null)).toThrow("Cannot read properties of null (reading 'type')")
    expect(() => avroToJsonSchema({ type: "record" })).toThrow("avroDefinition.fields is not iterable")
    expect(() => avroToJsonSchema({ type: "record", fields: "ab" })).toThrow(
      "Cannot read properties of undefined (reading 'type')",
    )
  })

  it("converts names to strings as JavaScript does", () => {
    expect([1, true, null, undefined, {}, ["a", null, [2, undefined]]].map(text)).toEqual([
      "1",
      "true",
      "null",
      "undefined",
      "[object Object]",
      "a,,2,",
    ])
  })

  it("knows the Avro schema formats", () => {
    expect(AVRO_FORMATS.size).toBe(6)
    expect(AVRO_FORMATS.has("application/vnd.apache.avro+yaml;version=1.8.2")).toBe(true)
  })
})

const at = (path: (string | number)[], data?: unknown): FunctionContext =>
  toContext(spectralContext({ path, data, formats: ["aas2", "aas2_6"] }))

const unused = (name: string) => ({
  message: "Potentially unused security scheme has been detected in AsyncAPI document.",
  path: ["components", "securitySchemes", name],
})

describe("parser-js rule functions", () => {
  it("are registered by name", () => {
    expect(Object.keys(asyncApiParserFunctions)).toHaveLength(4)
  })

  it("checkId: the id of the message, its traits merged", async () => {
    const context = at(["components", "messages", "m"])
    const options = { idField: "messageId" }
    expect(await asyncApiParserCheckId({ traits: [{ messageId: "a" }] }, options, context)).toBeUndefined()
    expect(await asyncApiParserCheckId({ messageId: "" }, options, context)).toEqual([
      { message: '#{{print("property")}}must be truthy' },
    ])
    expect(await asyncApiParserCheckId({ operationId: "x" }, {}, context)).toHaveLength(1)
    expect(await asyncApiParserCheckId({ traits: [1] }, options, context)).toBeUndefined()
    expect(() => asyncApiParserCheckId({}, { idField: "x" }, context)).toThrow()
  })

  it("unusedSecuritySchemes: schemes no server or operation requires", async () => {
    const context = at([])
    const document = {
      servers: { a: { security: [{ s1: [] }] }, b: {}, c: { security: "x" } },
      channels: { ch: { publish: { security: [{ s2: [] }, "s3"] }, subscribe: {} } },
      components: { securitySchemes: { s1: {}, s2: {}, s3: {}, s4: {}, 0: {} } },
    }
    expect(await asyncApiParserUnusedSecuritySchemes(document, null, context)).toEqual([unused("s3"), unused("s4")])
    expect(await asyncApiParserUnusedSecuritySchemes({ components: {} }, null, context)).toBeUndefined()
    expect(await asyncApiParserUnusedSecuritySchemes({}, null, context)).toBeUndefined()
    const servers = { servers: [{ security: [{ s: [] }] }], components: { securitySchemes: { s: {} } } }
    expect(await asyncApiParserUnusedSecuritySchemes(servers, null, context)).toEqual([unused("s")])
    const broken = { servers: { a: { security: [null] } }, components: { securitySchemes: {} } }
    expect(() => asyncApiParserUnusedSecuritySchemes(broken, null, context)).toThrow(
      "Cannot convert undefined or null to object",
    )
    expect(() =>
      asyncApiParserUnusedSecuritySchemes({ servers: { a: null }, components: broken.components }, null, context),
    ).toThrow("Cannot read properties of null (reading 'security')")
  })

  it("operationMessagesUnambiguity: messages of the operation's channel", async () => {
    const context = at(["operations", "op"])
    const outside = {
      message: "Operation message does not belong to the specified channel.",
      path: ["operations", "op", "messages", 1],
    }
    const operation = {
      channel: { $ref: "#/channels/a" },
      messages: [{ $ref: "#/channels/a/messages/m" }, { $ref: "#/channels/b/messages/m" }, {}],
    }
    expect(await asyncApiParserOperationMessagesUnambiguity(operation, null, context)).toEqual([outside])
    expect(await asyncApiParserOperationMessagesUnambiguity({ messages: [{ $ref: "#/x" }] }, null, context)).toEqual([
      { ...outside, path: ["operations", "op", "messages", 0] },
    ])
    expect(await asyncApiParserOperationMessagesUnambiguity({}, null, context)).toEqual([])
    const invalid = { channel: { $ref: "#/channels/a b" }, messages: [{ $ref: "#/elsewhere" }] }
    expect(await asyncApiParserOperationMessagesUnambiguity(invalid, null, context)).toBeUndefined()
  })
})

const AVRO = "application/vnd.apache.avro;version=1.9.0"

describe("parser-js's message examples with an explicit schemaFormat", () => {
  const document = { asyncapi: "2.6.0" }
  const context = at(["components", "messages", "m"], document)
  const run = (message: unknown, data: unknown = document) =>
    asyncApiParserMessageExamples(message, null, at(["components", "messages", "m"], data))

  it("validates example payloads against the payload its format's parser gives", async () => {
    const payload = { type: "record", name: "R", fields: [{ name: "n", type: "int" }] }
    const message = { schemaFormat: AVRO, payload, examples: [{ payload: { n: "x" } }, { headers: {} }, {}] }
    expect(await run(message)).toEqual([
      { message: '"n" property type must be integer', path: [...context.path, "examples", 0, "payload", "n"] },
    ])
    const jsonSchema = { schemaFormat: 1, payload: { type: "string" }, examples: [{ payload: 2 }] }
    expect(await run(jsonSchema)).toEqual([
      { message: '"payload" property type must be string', path: [...context.path, "examples", 0, "payload"] },
    ])
    expect(await run({ payload: { type: "string" }, examples: {} })).toEqual([])
  })

  it("reports a schema its parser cannot convert, and skips messages without examples or payload", async () => {
    const message = { schemaFormat: AVRO, payload: { type: "record" }, examples: [{ payload: 1 }] }
    expect(await run(message)).toEqual([
      {
        message:
          "Error thrown during schema validation. Name: TypeError, message: avroDefinition.fields is not iterable",
        path: [...context.path, "payload"],
      },
    ])
    expect(await run({ payload: {} })).toBeUndefined()
    expect(await run({ examples: [] })).toBeUndefined()
    expect(await run({ examples: [], payload: {}, name: 1 })).toBeUndefined()
  })

  it("throws where parser-js throws", () => {
    const message = { payload: { type: "string" }, examples: [null] }
    expect(() => run(message)).toThrow("Cannot read properties of null (reading 'payload')")
    expect(() => run({ payload: "text", examples: [{ payload: 1 }] })).toThrow()
    expect(() => run(message, {})).toThrow("Cannot read properties of undefined (reading 'split')")
    expect(() => run(message, { asyncapi: 2 })).toThrow("version.split is not a function")
    expect(() => run(message, { asyncapi: "2.0" })).toThrow("Cannot read properties of undefined (reading 'split')")
  })
})
