// The AsyncAPI functions against spectral-rulesets 1.23.1 (and its mergeTraits and prepareResults).

import { describe, expect, it } from "vite-plus/test"
import {
  compare,
  mergeTraitsOracle,
  prepareResultsOracle,
  spectralContext,
  toContext,
  type CaseContext,
} from "../../oracle.ts"
import {
  createAsyncApiDocumentSchema,
  prepareAsyncApiResults,
} from "../../../../src/rules/spectral/asyncapi/document-schema.ts"
import { mergeTraits } from "../../../../src/rules/spectral/asyncapi/merge-traits.ts"
import { createAsyncApiPayloadValidation } from "../../../../src/rules/spectral/asyncapi/schema-functions.ts"
import { copyOfSchema, selectAsyncApiSchema } from "../../../../src/rules/spectral/asyncapi/specs.ts"

type Case = readonly [input: unknown, options: unknown, context?: CaseContext]

const check = async (name: string, cases: readonly Case[]): Promise<number> => {
  let withResults = 0
  for (const [input, options, context = {}] of cases) {
    const { expected, actual } = await compare(name, input, options, context)
    expect({ name, input, options, actual }).toEqual({ name, input, options, actual: expected })
    if (expected !== "[]") withResults++
  }
  return withResults
}

const formatsOf = (version: string): string[] => {
  const [major, minor] = version.split(".")
  return major === "2" ? ["aas2", `aas2_${minor}`] : version === "3.9.0" ? ["aas3"] : ["aas3", `aas3_${minor}`]
}

const V2 = {
  asyncapi: "2.6.0",
  info: { title: "t", version: "1" },
  servers: { prod: { url: "x", protocol: "kafka" } },
  channels: {
    "users/{id}": {
      servers: ["prod", "missing"],
      parameters: { other: {} },
      subscribe: {
        operationId: "op",
        message: {
          messageId: "m1",
          payload: { type: "object", properties: { a: { type: "string" } } },
          headers: { type: "object", required: ["h"] },
          traits: [
            { messageId: "m2", payload: { properties: { b: { type: "integer" } } } },
            "ab",
            null,
            { headers: null },
          ],
          examples: [{ payload: { a: 1, b: "x" }, headers: {} }, { payload: { a: "ok" } }, 1],
        },
      },
      publish: {
        operationId: "op",
        traits: [{ operationId: "op2" }],
        message: { oneOf: [{ messageId: "m2" }, null, { messageId: "m3" }] },
      },
    },
    other: { publish: { operationId: "op2", message: { messageId: "m3" } }, subscribe: null },
  },
  components: {
    securitySchemes: {
      oauth: { type: "oauth2", flows: { implicit: { scopes: { read: "" } }, password: null } },
      key: { type: "apiKey" },
    },
  },
}

const contextOf = (formats: string[]) => toContext(spectralContext({ formats }))

const error = (
  instancePath: string,
  keyword: string,
  params: Record<string, unknown> = {},
): Record<string, unknown> => ({
  instancePath,
  keyword,
  params,
  schemaPath: "#",
  message: "m",
})

const errors = (): Record<string, unknown>[] => [
  error("/a", "required", { missingProperty: "$ref" }),
  error("/a", "additionalProperties", { additionalProperty: "x" }),
  error("/b", "type"),
  error("/b", "enum"),
  error("/c/d", "type"),
  error("/c", "oneOf"),
  error("", "oneOf"),
  error("/e", "required", { missingProperty: "$ref" }),
  error("/e", "type"),
]

describe("structure functions", () => {
  it("asyncApiChannelParameters", async () => {
    const cases: Case[] = [
      [{ parameters: { other: {} } }, null, { path: ["channels", "users/{id}/{x}"] }],
      [{ parameters: {}, address: "a/{b}" }, null, { path: ["channels", "c"] }],
      [{ parameters: {}, address: null }, null, { path: ["channels", "c"] }],
      [{ parameters: { a: {} } }, null, { path: ["channels", 1] }],
      [{ parameters: { id: {} } }, null, { path: ["channels", "users/{id}"] }],
      [{ parameters: 1 }, null, { path: ["c"] }],
    ]
    expect(await check("asyncApiChannelParameters", cases)).toBeGreaterThan(0)
  })

  it("asyncApi2ChannelServers", async () => {
    const cases: Case[] = [
      [V2, null],
      [{ channels: { a: {} } }, null],
      [{ servers: {} }, null],
      [{ channels: { a: { servers: [1] } } }, null],
    ]
    expect(await check("asyncApi2ChannelServers", cases)).toBeGreaterThan(0)
  })

  it("uniqueness of message and operation ids", async () => {
    const quirk = { channels: { subscribe: { message: { payload: {} } } } }
    const cases: Case[] = [
      [V2, null],
      [{}, null],
      [{ channels: [] }, null],
      [quirk, null],
      [{ channels: { a: null } }, null],
      [{ channels: { a: { subscribe: { message: {} }, publish: { operationId: 1, message: 1 } } } }, null],
    ]
    expect(await check("asyncApi2MessageIdUniqueness", cases)).toBeGreaterThan(0)
    expect(await check("asyncApi2OperationIdUniqueness", cases)).toBeGreaterThan(0)
  })

  it("asyncApiSecurity", async () => {
    const requirement = { oauth: ["read", "write"], key: [], missing: [] }
    const cases: Case[] = [
      [requirement, { objectType: "Server" }, { data: V2, path: ["servers", "prod", "security", 0] }],
      [requirement, {}, { data: V2 }],
      [requirement, { objectType: "Operation" }, { data: { components: { securitySchemes: "ab" } } }],
      [requirement, { objectType: "Operation" }, { data: { components: { securitySchemes: 5 } } }],
      [requirement, { objectType: "Operation" }, { data: { components: { securitySchemes: null } } }],
      [requirement, { objectType: "Operation" }, { data: "x" }],
      [
        { oauth: ["a"] },
        { objectType: "Server" },
        {
          data: {
            components: { securitySchemes: { oauth: { type: "oauth2", flows: { implicit: { scopes: "ab" } } } } },
          },
        },
      ],
      [
        { oauth: ["a"] },
        { objectType: "Server" },
        {
          data: { components: { securitySchemes: { oauth: { type: "oauth2", flows: { implicit: { scopes: 1 } } } } } },
        },
      ],
      [
        { oauth: ["a"] },
        { objectType: "Server" },
        { data: { components: { securitySchemes: { oauth: { type: "oauth2", flows: { implicit: {} } } } } } },
      ],
      [
        { oauth: ["a"] },
        { objectType: "Server" },
        { data: { components: { securitySchemes: { oauth: { type: "oauth2", flows: "x" } } } } },
      ],
      [
        { oauth: ["a"] },
        { objectType: "Server" },
        { data: { components: { securitySchemes: { oauth: { type: "oauth2" } } } } },
      ],
      [{ a: [1] }, { objectType: "Server" }, { data: V2 }],
    ]
    expect(await check("asyncApiSecurity", cases)).toBeGreaterThan(0)
  })
})

describe("schema functions", () => {
  it("asyncApi2MessageExamplesValidation merges traits first", async () => {
    const message = V2.channels["users/{id}"].subscribe.message
    const cases: Case[] = [
      [message, null, { path: ["channels", "users/{id}", "subscribe", "message"] }],
      [{ examples: [{ payload: 1 }], payload: { type: "string" } }, null],
      [{ examples: [{ headers: 1 }] }, null],
      [{ examples: [{ payload: 1 }], payload: "x" }, null],
      [{ examples: [null] }, null],
      [{ examples: {} }, null],
      [{ examples: 0 }, null],
      [{ name: 1 }, null],
      [
        {
          examples: [{ payload: { a: 1 } }],
          payload: { type: "object", properties: { a: { type: "string" } }, errorMessage: "x" },
        },
        null,
      ],
    ]
    expect(await check("asyncApi2MessageExamplesValidation", cases)).toBeGreaterThan(0)
  })

  it("asyncApiSchemaValidation", async () => {
    const schema = { type: "number", default: "x", examples: [1, "a", true] }
    const cases: Case[] = [
      [schema, { type: "default" }],
      [schema, { type: "examples" }],
      [{ type: "number", default: true }, { type: "default" }],
      [{ type: "number" }, { type: "default" }],
      [{ type: "number" }, { type: "examples" }],
      [{ examples: 1 }, { type: "examples" }],
      ["x", { type: "examples" }],
      [schema, { type: "other" }],
      [schema, {}],
    ]
    expect(await check("asyncApiSchemaValidation", cases)).toBeGreaterThan(0)
  })

  it("asyncApiPayloadValidation", async () => {
    const payloads = [{ type: "object", properties: { a: { type: "strin" } } }, { type: 1 }, { type: "string" }, "x"]
    const cases: Case[] = ["2.0.0", "2.6.0", "3.0.0", "3.1.0", "3.9.0"].flatMap((version) =>
      payloads.map((payload): Case => [payload, null, { formats: formatsOf(version), path: ["p"] }]),
    )
    expect(
      await check("asyncApiPayloadValidation", [
        ...cases,
        [{}, null, { formats: null }],
        [{}, null, { formats: ["oas3"] }],
      ]),
    ).toBeGreaterThan(0)
  })
})

describe("asyncApiDocumentSchema", () => {
  const v3 = {
    asyncapi: "3.0.0",
    info: { title: "t", version: "1" },
    channels: { c: { address: "x", servers: [{ $ref: "#/servers/s" }] } },
    operations: { o: { action: "send", channel: { $ref: "#/channels/c" }, x: 1 } },
    servers: { s: { host: "h", protocol: "p" } },
  }
  const resolvedV3 = {
    ...v3,
    channels: { c: { address: "x", servers: [{ host: "h", protocol: "p" }] } },
    operations: { o: { action: "send", channel: { address: "x" }, x: 1 } },
  }

  it("gives Spectral's results for every version, resolved and unresolved", async () => {
    const documents: [unknown, string][] = [
      [V2, "2.6.0"],
      [{ ...V2, info: { $ref: "#/x" } }, "2.6.0"],
      [{ ...V2, asyncapi: "2.0.0", info: { title: 1 } }, "2.0.0"],
      [{ ...V2, asyncapi: "2.3.0", channels: { a: { subscribe: { message: { $ref: "#/x" } } } } }, "2.3.0"],
      [v3, "3.0.0"],
      [{ ...v3, asyncapi: "3.1.0" }, "3.1.0"],
      [{ ...v3, asyncapi: "3.9.0" }, "3.9.0"],
    ]
    for (const [document, version] of documents)
      for (const resolved of [true, false]) {
        const data = version.startsWith("3") && resolved ? resolvedV3 : document
        const { expected, actual } = await compare(
          "asyncApiDocumentSchema",
          data,
          { resolved },
          { formats: formatsOf(version), data },
        )
        expect([version, resolved, actual]).toEqual([version, resolved, expected])
      }
  })

  it("needs AsyncAPI formats and valid options", async () => {
    for (const formats of [null, ["oas3"]])
      expect(await compare("asyncApiDocumentSchema", {}, { resolved: true }, { formats })).toEqual({
        expected: "[]",
        actual: "[]",
      })
    const { expected, actual } = await compare("asyncApiDocumentSchema", {}, {}, { formats: ["aas2", "aas2_6"] })
    expect(actual).toBe(expected)
  })

  it("prepares Ajv errors like Spectral", () => {
    const mine = errors()
    const theirs = errors()
    prepareAsyncApiResults(mine as never)
    prepareResultsOracle(theirs)
    expect(mine).toEqual(theirs)
  })

  it("is robust to schemas without the expected members", async () => {
    const specs = {
      "2.6.0": { $id: "http://asyncapi.com/definitions/2.6.0/asyncapi.json" },
      "3.5.0": { definitions: {} },
    }
    const fn = createAsyncApiDocumentSchema(specs)
    expect(await fn({}, { resolved: true }, contextOf(["aas2", "aas2_6"]))).toEqual([])
    expect(await fn({}, { resolved: true }, contextOf(["aas3"]))).toEqual([])
    expect(await fn({}, { resolved: true }, contextOf(["aas3", "aas3_0"]))).toEqual([])
    const payload = createAsyncApiPayloadValidation({})
    expect(await payload({}, null, contextOf(["aas3"]))).toBeUndefined()
    expect(selectAsyncApiSchema({}, new Set())).toBeUndefined()
    expect(copyOfSchema({}, "1.0.0")).toEqual({})
  })
})

describe("mergeTraits", () => {
  it("merges like spectral-rulesets", () => {
    const values = [
      { a: 1 },
      { traits: "x" },
      {
        a: { b: 1, c: { d: 2 } },
        traits: [{ a: { b: null, c: { e: 3 } } }, { a: 5 }, null, 7, "xy", { f: { g: null } }, [1]],
      },
      { a: 1, traits: [{ a: { b: 1 } }] },
    ]
    for (const value of values) expect(mergeTraits(value)).toEqual(mergeTraitsOracle(value))
  })
})
