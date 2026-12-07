// oasDocumentSchema against spectral-rulesets' precompiled validators, and its helpers against the libraries
// Spectral uses (@stoplight/json's resolveInlineRef, leven 3.1.0).

import { createRequire } from "node:module"
import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { compare, spectralContext, toContext, type CaseContext } from "../../oracle.ts"
import { resolveInlineRef } from "../../../../src/rules/spectral/oas/inline-ref.ts"
import { leven } from "../../../../src/rules/spectral/oas/leven.ts"
import { createOasDocumentSchema } from "../../../../src/rules/spectral/oas/document-schema.ts"

const require = createRequire(import.meta.url)
const json = require("@stoplight/json")
const rulesetsRequire = createRequire(require.resolve("@stoplight/spectral-rulesets"))
const levenOracle = rulesetsRequire("leven")

const info = { title: "t", version: "1" }

const DOCUMENTS: readonly [unknown, readonly string[]][] = [
  [{ swagger: "2.0", info, paths: {} }, ["oas2"]],
  [{ swagger: "2.0", paths: { "/a": { get: { responses: {} } } }, schemes: ["htp", 1], x: 1 }, ["oas2"]],
  [
    {
      swagger: "2.0",
      info,
      paths: {},
      parameters: { p: { name: "p", in: "qury" } },
      definitions: { a: { type: "strin" } },
    },
    ["oas2"],
  ],
  [
    {
      openapi: "3.0.0",
      info,
      paths: { "/a": { get: { responses: { 200: { description: "x" } }, parameters: [{ name: "a", in: "pth" }] } } },
    },
    ["oas3", "oas3_0"],
  ],
  [
    {
      openapi: "3.0.0",
      info,
      paths: { "/a": { get: { responses: {}, parameters: [{ $ref: "#/components/parameters/p", in: "qury" }] } } },
      components: {
        parameters: { p: { name: "p", in: "qury", description: "d" } },
        schemas: { a: { type: "object", nullable: "yes" } },
      },
    },
    ["oas3", "oas3_0"],
  ],
  [
    {
      openapi: "3.0.0",
      info,
      paths: {},
      components: { securitySchemes: { a: { type: "oauth2", flows: { implicit: {} } }, b: { type: "http" } } },
    },
    ["oas3", "oas3_0"],
  ],
  [
    {
      openapi: "3.0.0",
      info,
      paths: { "/a": { get: { parameters: [{ $ref: "other.yaml#/p", in: "qury" }], responses: {} } } },
    },
    ["oas3", "oas3_0"],
  ],
  [
    {
      openapi: "3.1.0",
      info,
      webhooks: { a: { get: { responses: { 200: {} } } } },
      components: { schemas: { a: { type: "nope" } } },
    },
    ["oas3", "oas3_1"],
  ],
  [{ openapi: "3.1.0", info: { title: 1 }, paths: { a: {} } }, ["oas3", "oas3_1"]],
  [
    {
      openapi: "3.2.0",
      info,
      paths: { "/a": { query: { responses: { 200: { description: "x" } } } } },
      servers: [{ url: 1 }],
    },
    ["oas3", "oas3_2"],
  ],
  [{ openapi: "3.2.0", info, paths: {}, tags: [{ name: "a", kind: 1 }], jsonSchemaDialect: 1 }, ["oas3", "oas3_2"]],
  ["text", ["oas3", "oas3_0"]],
]

const contextOf = (formats: string[]) => toContext(spectralContext({ formats }))

describe("oasDocumentSchema", () => {
  it("gives the results of Spectral's precompiled validators", async () => {
    let withResults = 0
    for (const [document, formats] of DOCUMENTS) {
      const spec: CaseContext = { formats, data: document }
      const { expected, actual } = await compare("oasDocumentSchema", document, null, spec)
      expect([formats, document, actual]).toEqual([formats, document, expected])
      if (expected !== "[]") withResults++
    }
    expect(withResults).toBeGreaterThan(8)
  })

  it("needs formats", async () => {
    expect(await compare("oasDocumentSchema", {}, null, { formats: null })).toEqual({ expected: "[]", actual: "[]" })
  })

  it("suggests the closest allowed string", async () => {
    const fn = createOasDocumentSchema({
      oas2_0: { properties: { a: { enum: [1, 2] }, b: { enum: ["xyz"] }, c: { enum: ["abc", "abd"] } } },
      oas3_0: { enum: ["a"] },
      oas3_1: {},
      oas3_2: {},
    })
    expect(await fn({ a: "x", b: "q", c: "abx" }, null, contextOf(["oas2"]))).toEqual([
      { message: '"a" property must be equal to one of the allowed values: 1, 2', path: ["a"] },
      { message: '"b" property must be equal to one of the allowed values: "xyz". Did you mean "xyz"?', path: ["b"] },
      {
        message: '"c" property must be equal to one of the allowed values: "abc", "abd". Did you mean "abc"?',
        path: ["c"],
      },
    ])
    expect(await fn({ c: "zzzzzz" }, null, contextOf(["oas2"]))).toEqual([
      { message: '"c" property must be equal to one of the allowed values: "abc", "abd"', path: ["c"] },
    ])
    expect(await fn("b", null, contextOf(["oas3", "oas3_0"]))).toEqual([
      { message: 'must be equal to one of the allowed values: "a"', path: [] },
    ])
  })

  it("reports what the validator cannot compile", async () => {
    const fn = createOasDocumentSchema({ oas2_0: { type: "nope" }, oas3_0: {}, oas3_1: {}, oas3_2: {} })
    const context = toContext(spectralContext({ formats: ["oas2"] }))
    expect(await fn({}, null, context)).toEqual([{ message: expect.stringContaining("schema is invalid"), path: [] }])
  })
})

describe("resolveInlineRef", () => {
  const document = {
    a: { $ref: "#/b", description: "over", summary: "s" },
    s: { $ref: "#/b", summary: "s" },
    t: { $ref: "#/b", description: "d" },
    b: { c: "value", d: { $ref: "#/b/c" } },
    loop: { $ref: "#/loop2" },
    loop2: { $ref: "#/loop" },
    bad: { $ref: 1 },
    ext: { $ref: "x.yaml#/a" },
    arr: [{ $ref: "#/b" }],
    plain: { description: "x", $ref: "#/b/c" },
  }
  const refs = [
    "#/s",
    "#/t",
    "#/a",
    "#/a/c",
    "#/b/d",
    "#/loop",
    "#/loop/x",
    "#/bad",
    "#/ext",
    "#/arr/0/c",
    "#/plain",
    "#/missing",
    "#",
    "",
    "x#/a",
    "#/b/c/length",
  ]

  it("reads values like @stoplight/json", () => {
    for (const ref of refs) {
      const outcome = (read: (doc: unknown, ref: string) => unknown): unknown => {
        try {
          return read(document, ref)
        } catch (error) {
          return (error as Error).constructor.name
        }
      }
      expect([ref, outcome(resolveInlineRef)]).toEqual([ref, outcome(json.resolveInlineRef)])
    }
    const rooted = { $ref: "#/x", x: { y: "z" } }
    expect(resolveInlineRef(rooted, "#")).toEqual(json.resolveInlineRef(rooted, "#"))
  })
})

describe("leven", () => {
  it("measures like leven 3.1.0", () => {
    fc.assert(fc.property(fc.string(), fc.string(), (a, b) => leven(a, b) === levenOracle(a, b)))
  })
})
