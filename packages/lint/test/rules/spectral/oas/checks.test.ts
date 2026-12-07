// The structural OpenAPI functions and the shared functions against spectral-rulesets 1.23.1: the same results
// (message, path) for the same input, options and context.

import { describe, expect, it } from "vite-plus/test"
import { compare, type CaseContext } from "../../oracle.ts"
import { getAllOperations } from "../../../../src/rules/spectral/oas/operations.ts"

type Case = readonly [input: unknown, options: unknown, context?: CaseContext]

const check = async (name: string, cases: readonly Case[]): Promise<number> => {
  let withResults = 0
  for (const [input, options, context = {}] of cases) {
    const { expected, actual } = await compare(name, input, options, context)
    expect({ name, input, actual }).toEqual({ name, input, actual: expected })
    if (expected !== "[]") withResults++
  }
  return withResults
}

const OAS3: CaseContext = { formats: ["oas3", "oas3_0"] }

const p = (name: unknown, location: unknown): object => ({ name, in: location })

const param = (name: unknown, required: unknown = true): object => ({ in: "path", name, required })

describe("operation functions", () => {
  it("oasOpParams", async () => {
    const cases: Case[] = [
      [[p("a", "query")], null],
      [
        [p("a", "query"), p("a", "query"), p("a", "path"), { $ref: "#/x" }, null, 1],
        null,
        { path: ["paths", "/a", "get", "parameters"] },
      ],
      [[p("a", "body"), p("b", "formData"), p("c", "body"), p("d", "body")], null],
      [[[], [], p(1, 2)], null],
      ["x", null],
      [[], {}],
    ]
    expect(await check("oasOpParams", cases)).toBeGreaterThan(0)
  })

  it("oasOpFormDataConsumeCheck", async () => {
    const cases: Case[] = [
      [{ consumes: ["application/json"], parameters: [{ in: "formData" }] }, null],
      [{ consumes: ["multipart/form-data"], parameters: [{ in: "formData" }] }, null],
      [{ consumes: [null, {}], parameters: [null, { in: "query" }] }, null],
      [{ consumes: ["a"], parameters: [{ in: "formData" }] }, null],
      [{ consumes: "a", parameters: [] }, null],
    ]
    expect(await check("oasOpFormDataConsumeCheck", cases)).toBeGreaterThan(0)
  })

  it("oasOpIdUnique and getAllOperations", async () => {
    const paths = {
      "/a": {
        get: { operationId: "x" },
        post: { operationId: "x" },
        put: { operationId: 1 },
        delete: {},
        foo: { operationId: "x" },
        parameters: [],
      },
      "/b": { get: { operationId: "x" }, patch: { operationId: 1 }, head: [] },
      "/c": null,
      "/d": [],
    }
    expect(
      await check("oasOpIdUnique", [
        [paths, null],
        [[], null],
      ]),
    ).toBe(1)
    expect(getAllOperations([])).toEqual([])
  })

  it("oasOpSuccessResponse", async () => {
    const cases: Case[] = [
      [{ 200: {} }, null],
      [{ "2XX": {} }, null, OAS3],
      [{ "2XX": {} }, null, { formats: ["oas2"] }],
      [{ "3XX": {}, 400: {} }, null, OAS3],
      [{ default: {}, 400: {} }, null, { formats: null }],
      [{ " 302 ": {} }, null],
    ]
    expect(await check("oasOpSuccessResponse", cases)).toBeGreaterThan(0)
  })
})

describe("schema functions", () => {
  it("oasDiscriminator", async () => {
    const cases: Case[] = [
      [{ discriminator: "type", properties: { type: {} }, required: ["type"] }, null, { path: ["s"] }],
      [{ discriminator: "type", properties: [], required: "type" }, null, { path: ["s"] }],
      [{ discriminator: "type" }, null],
      [{ discriminator: 1 }, null],
    ]
    expect(await check("oasDiscriminator", cases)).toBeGreaterThan(0)
  })

  it("typedEnum", async () => {
    const values = ["a", 1, 1.5, null, true, [], {}]
    const cases: Case[] = [
      ...["string", "integer", "number", "boolean", "null", "array", "object"].map((type): Case => [
        { type, enum: values },
        null,
        OAS3,
      ]),
      [{ type: ["string", "integer"], enum: values }, null, OAS3],
      [{ type: "string", nullable: true, enum: values }, null, OAS3],
      [{ type: ["string"], nullable: true, enum: values }, null, OAS3],
      [{ type: "string", nullable: true, enum: values }, null, { formats: ["oas3", "oas3_1"] }],
      [{ type: "string", "x-nullable": true, enum: values }, null, { formats: ["oas2"] }],
      [{ type: "string", "x-nullable": true, enum: values }, null, { formats: null }],
      [{ type: "string", enum: ["a"] }, null, OAS3],
      [{ type: 1, enum: [] }, null],
    ]
    expect(await check("typedEnum", cases)).toBeGreaterThan(0)
  })

  it("refSiblings", async () => {
    const data = {
      a: { $ref: "#/b", description: "x", "x-y": 1 },
      b: { $ref: "#/c" },
      c: [{ $ref: "#/b", x: 1 }],
      d: "s",
    }
    const cases: Case[] = [
      [null, null, { data, path: ["a", "$ref"] }],
      [null, null, { data, path: ["b", "$ref"] }],
      [null, null, { data, path: ["c", 0, "$ref"] }],
      [null, null, { data, path: ["d", "x", "$ref"] }],
      [null, null, { data, path: [] }],
      [null, null, { data, path: ["$ref"] }],
    ]
    expect(await check("refSiblings", cases)).toBeGreaterThan(0)
  })
})

describe("oasPathParam", () => {
  it("checks path templates and parameters", async () => {
    const paths = {
      "/a/{id}": {
        parameters: [param("id")],
        get: {},
        post: { parameters: [param("other"), param("id", false), param("id")] },
      },
      "/a/{other}": { get: { parameters: [param("other")] } },
      "/b/{x}/{x}/{y*}/{;z}": {
        parameters: [param("x"), null, { in: "query", name: "x" }, { in: "path" }],
        get: { parameters: "no" },
        parameters2: {},
      },
      "/c/{1}/{name}": {
        put: { parameters: [param(1), param("name", "yes"), param("name")] },
        foo: { parameters: [param("q")] },
        trace: null,
      },
      "/d": null,
      "/e": { get: { parameters: [param("unused")] } },
    }
    expect(
      await check("oasPathParam", [
        [paths, null],
        [[], null],
      ]),
    ).toBe(1)
  })
})

describe("oasPathParam on a template name used three times", () => {
  it("gives Spectral's results once each (Spectral repeats identical ones, which its de-duplication merges)", async () => {
    const paths = { "/c/{x}/{x}/{x}/{y}/{y}": { get: { parameters: [param("x"), param("y")] } } }
    const { expected, actual } = await compare("oasPathParam", paths, null)
    const distinct = [...new Set((JSON.parse(expected) as unknown[]).map((item) => JSON.stringify(item)))]
    expect(JSON.parse(actual)).toEqual(distinct.map((item) => JSON.parse(item) as unknown))
    expect(JSON.parse(expected)).toHaveLength(3)
  })
})

describe("security and tags", () => {
  const oas2 = {
    swagger: "2.0",
    securityDefinitions: { basic: { type: "basic" }, oauth: { type: "oauth2", scopes: { read: "" } }, plain: "x" },
  }
  const oas3 = {
    openapi: "3.0.0",
    components: {
      securitySchemes: {
        oauth: { type: "oauth2", flows: { implicit: { scopes: { read: "" } }, password: null, x: { scopes: [] } } },
        noFlows: { type: "oauth2" },
        plain: { type: "http" },
      },
    },
  }

  it("oasSecurityDefined", async () => {
    const requirement = { basic: [], oauth: ["read", "write"], missing: [], plain: ["x"], noFlows: ["a"] }
    const cases: Case[] = [
      [requirement, { oasVersion: 2 }, { data: oas2, path: ["security", 0] }],
      [requirement, { oasVersion: 3 }, { data: oas3, path: ["paths", "/a", "get", "security", 0] }],
      [requirement, {}, { data: oas3, path: ["security", 0] }],
      [requirement, { oasVersion: 3 }, { data: { openapi: "3.0.0" }, path: ["security", 0] }],
      [
        requirement,
        { oasVersion: 2 },
        { data: { swagger: "2.0", securityDefinitions: { oauth: { scopes: [] } } }, path: ["security", 0] },
      ],
      [{}, { oasVersion: 3 }, { data: oas3 }],
      [{ basic: [], oauth: ["read"] }, { oasVersion: 2 }, { data: oas2 }],
      [{ a: [] }, { oasVersion: 3 }, { data: [] }],
      [{ a: [1] }, { oasVersion: 3 }, { data: oas3 }],
    ]
    expect(await check("oasSecurityDefined", cases)).toBeGreaterThan(0)
  })

  it("oasTagDefined", async () => {
    const document = {
      tags: [{ name: "a" }, { name: 1 }, null, "b"],
      paths: { "/x": { get: { tags: ["a", "b", 1] }, post: { tags: "a" }, put: {} } },
    }
    expect(
      await check("oasTagDefined", [
        [document, null],
        [{ paths: {}, tags: {} }, null],
      ]),
    ).toBe(1)
  })

  it("oasUnusedComponent", async () => {
    const data = { components: { schemas: { a: {}, b: {} }, responses: [], parameters: { p: {} }, examples: null } }
    const cases: Case[] = [
      [data, null, { data, graph: ["#/components/schemas/a"] }],
      [data, null, { data, graph: null }],
      [{ components: 1 }, null, { data, graph: [] }],
    ]
    expect(await check("oasUnusedComponent", cases)).toBeGreaterThan(0)
  })
})

describe("shared functions", () => {
  it("uniquenessTags", async () => {
    const cases: Case[] = [
      [[{ name: "a" }, { name: "b" }, { name: "a" }, { name: "a" }], null, { path: ["tags"] }],
      [[{ name: "a" }], null],
      [[{ name: 1 }], null],
    ]
    expect(await check("uniquenessTags", cases)).toBeGreaterThan(0)
  })

  it("serverVariables", async () => {
    const variables = {
      a: { enum: ["x", "y"], default: "z" },
      b: { default: "v" },
      c: {},
      unused: { default: "u" },
    }
    const cases: Case[] = [
      [{ url: "https://{a}.example.com/{b}/{c}/{d}", variables }, null, { path: ["servers", 0] }],
      [
        { url: "https://{a}.example.com/{b}/{c}", variables },
        { requireDefault: true, checkSubstitutions: true },
        { path: ["servers", 0] },
      ],
      [
        { url: "{a}://{b}", variables: { a: { enum: ["1", "2", "3", "4", "5", "6"] }, b: { enum: ["x y"] } } },
        { checkSubstitutions: true },
      ],
      [{ url: "{a}:x", variables: { a: { enum: ["h", "t"] } } }, { checkSubstitutions: true }],
      [{ url: "https://x.com/{a}", variables: { a: { enum: [] } } }, { checkSubstitutions: true }],
      [{ url: "https://x.com" }, { checkSubstitutions: true }],
      [{ url: "https://x.com/{a}", variables: { b: {} } }, { checkSubstitutions: true }],
      [{ url: "{a}", variables: { a: { enum: ["", "x", "https://ok"] } } }, { checkSubstitutions: true }],
      [{ url: "https://x.com/{a}" }, null],
      [{ url: "https://x.com", variables: {} }, null],
      [{ url: 1 }, null],
      [{ url: "x", variables: { a: { enum: [1] } } }, null],
      [{ url: "x" }, { other: true }],
    ]
    expect(await check("serverVariables", cases)).toBeGreaterThan(0)
  })
})
