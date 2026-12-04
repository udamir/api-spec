// Edge cases of the C4c rules: odd values in documents, references that cannot be followed, contexts without the
// engine's members.

import { describe, expect, it } from "vite-plus/test"
import type { NativeRuleContext } from "@fast-lint/core"
import { oas30, oas31, REDOCLY, run, runRule } from "../../../test/native-c4c-support.ts"
import { channelsKebabCase } from "../asyncapi/channels.ts"
import { serverSecurityDefined } from "../asyncapi/security.ts"
import { noIllogicalCompositionKeywords } from "./composition.ts"
import { typedEnum } from "./enum.ts"
import { nativeChecker, redoclyChecker } from "./examples/checkers.ts"
import { redoclyCopy } from "./examples/redocly-copy.ts"
import { contextProblems } from "./examples/redocly-errors.ts"
import { validMediaExample } from "./examples/media-examples.ts"
import { validSchemaExample } from "./examples/schema-examples.ts"
import { redoclyMinLength } from "./min-length-redocly.ts"
import { requiredStringPropertyMissingMinLength, scalarPropertyMissingExample } from "./properties.ts"
import { noRequiredSchemaPropertiesUndefined } from "./required.ts"
import { resolveRef, valueAt } from "./resolve.ts"
import { dataOf } from "./sites.ts"

describe("references", () => {
  const root = { a: { $ref: "#/b" }, b: { $ref: "#/a" }, c: 1, d: { $ref: "#c" }, e: { $ref: "#/c/x" } }

  it("cycles, invalid pointers and paths through values end unresolved", () => {
    expect(resolveRef(root, root.a).value).toBeUndefined()
    expect(resolveRef(root, root.d).value).toBeUndefined()
    expect(resolveRef(root, root.e).value).toBeUndefined()
    expect(valueAt([1, [2]], [1, 0])).toBe(2)
  })

  it("the data of a context without the engine's root", () => {
    const context = { document: { data: 1 } } as unknown as NativeRuleContext
    expect(dataOf(context)).toBe(1)
  })
})

describe("odd documents", () => {
  it("a channels value that is not a map, a server that is not an object, no components", () => {
    const doc = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: [],
      servers: { s: "x", t: { security: [{ a: [] }] } },
    }
    expect(run(channelsKebabCase, doc, REDOCLY)).toEqual([])
    expect(run(serverSecurityDefined, doc)).toEqual([
      "/servers/t/security/0/a Server must not reference an undefined security scheme.",
    ])
    const v3 = {
      asyncapi: "3.0.0",
      info: { title: "t", version: "1" },
      servers: { s: { host: "h", protocol: "p", security: [{ $ref: "other.yaml" }] } },
    }
    expect(run(serverSecurityDefined, v3, REDOCLY)).toEqual([
      "/servers/s/security/0 There is no `other.yaml` security scheme defined. (key)",
    ])
  })

  it("schemas that are booleans, members that are not objects, versions without a string", () => {
    const doc = oas31({
      A: { properties: { a: true, b: { type: "string", enum: [1] } }, required: ["b"] },
      B: { oneOf: [1, { type: "string", title: 2 }, { type: "string", title: "" }], nullable: true },
    })
    expect(run(typedEnum, doc)).toHaveLength(1)
    expect(run(noIllogicalCompositionKeywords, doc)).toEqual([
      "/components/schemas/B/oneOf Schemas in `oneOf` must be mutually exclusive. Found overlapping schemas: schema at position 2 and schema at position 3. Both schemas accept `string`. (key)",
    ])
    const asyncNumber = { asyncapi: 2, info: { title: "t", version: "1" }, channels: { "a/": {} } }
    expect(run(channelsKebabCase, asyncNumber)).toEqual([])
  })

  it("required and minLength through references and composed references", () => {
    const doc = oas31({
      M: { $ref: "#/components/schemas/N", properties: { x: {} } },
      N: { type: "object" },
      S: { required: ["x"], allOf: [{ $ref: "#/components/schemas/M" }] },
      T: { $ref: "#/components/schemas/N", properties: { p: {} }, required: ["p"] },
      Str: { type: "string", minLength: 2 },
      U: {
        required: ["r", "s"],
        properties: { r: { $ref: "#/components/schemas/Str" }, s: { type: "string", minLength: 1 } },
      },
    })
    expect(run(noRequiredSchemaPropertiesUndefined, doc)).toEqual([])
    expect(run(requiredStringPropertyMissingMinLength, doc)).toEqual([])
    expect(runRule(redoclyMinLength(), doc)).toEqual([])
  })

  it("scalar properties under x-webhooks are reported on their key", () => {
    const doc = oas30(
      {},
      {},
      {
        "x-webhooks": {
          h: { post: { requestBody: { content: { "a/b": { schema: { properties: { p: { type: "string" } } } } } } } },
        },
      },
    )
    const without = { ...(doc as Record<string, unknown>) }
    delete without["components"]
    expect(run(scalarPropertyMissingExample, without, REDOCLY)).toEqual([
      '/x-webhooks/h/post/requestBody/content/a/b/schema/properties/p Scalar property should have "example" defined. (key)',
    ])
  })
})

const none = () => []

describe("example checkers", () => {
  const doc = oas30({
    S: { type: "string" },
    Cycle: { type: "object", properties: { next: { $ref: "#/components/schemas/Cycle" } } },
  })

  it("validate nothing for a schema that is not in the document or a root that is not an object", () => {
    const item = { schema: "/nope", value: 1, path: [], scope: "none", allErrors: false } as const
    expect(nativeChecker(doc, "oas3_0", none, false)(item)).toEqual([])
    expect(redoclyChecker(doc, "oas3_0", none, true)(item)).toEqual([])
    expect(nativeChecker(1, "oas3_0", none, false)(item)).toEqual([])
  })

  it("Redocly: references that do not resolve are not validated; cycles are followed", () => {
    const broken = oas30({ B: { $ref: "#/components/schemas/Gone" } })
    const check = redoclyChecker(broken, "oas3_0", none, true)
    expect(check({ schema: "/components/schemas/B", value: 1, path: ["x"], scope: "none", allErrors: true })).toEqual(
      [],
    )
    const cycle = redoclyChecker(doc, "oas3_0", none, true)
    expect(
      cycle({
        schema: "/components/schemas/Cycle",
        value: { next: { next: 1 } },
        path: ["x"],
        scope: "none",
        allErrors: true,
      }),
    ).toEqual([
      {
        path: ["x", "next", "next"],
        message: "Example value must conform to the schema: `next` property type must be object.",
        onKey: false,
      },
    ])
  })

  it("request and response members below arrays and allOf; deep values stop", () => {
    const root = {
      s: {
        type: "array",
        items: { allOf: [{ properties: { id: { readOnly: true }, n: { $ref: "#/n" } } }, { $ref: "#/missing" }, 1] },
      },
      n: { properties: { w: { writeOnly: true } } },
      t: 1,
    }
    expect(contextProblems(root, root.s, [{ id: 1, n: { w: 1 } }, 2], "request")).toEqual([
      { path: ["0", "id"], message: "`id` property must NOT be present in request context", onKey: false },
    ])
    expect(contextProblems(root, root.s, [{ id: 1, n: { w: 1 } }], "response")).toEqual([
      { path: ["0", "n", "w"], message: "`w` property must NOT be present in response context", onKey: false },
    ])
    expect(contextProblems(root, root.t, [1], "response")).toEqual([])
    const deep: { a?: unknown } = {}
    let cursor: { a?: unknown } = deep
    for (let i = 0; i < 70; i++) cursor = cursor.a = {}
    const looping = { properties: { a: { $ref: "#/l" } } }
    expect(contextProblems({ l: looping }, looping, deep, "request")).toEqual([])
    expect(contextProblems(root, root.s, [], "none")).toEqual([])
  })

  it("the copy: a primitive root, schemas that are not objects, `not` references, open copies once", () => {
    expect(redoclyCopy(1, [], { closed: true, draft4: false })).toEqual({ "x-fast-lint-open": [] })
    const root = {
      A: { properties: { a: {} } },
      B: { allOf: [{ $ref: "#/A" }], not: { $ref: "#/A" }, anyOf: [{ $ref: "#/C" }, { $ref: "#/A" }] },
      C: { type: "string" },
      D: true,
    }
    const nodes = ["A", "B", "C", "D"].map((key) => ({ path: [key] }) as never)
    const copy = redoclyCopy(root, nodes, { closed: true, draft4: true })
    expect(copy["x-fast-lint-open"]).toEqual([{ properties: { a: {} } }])
    expect(copy["B"]).toEqual({
      allOf: [{ $ref: "#/x-fast-lint-open/0" }],
      not: { $ref: "#/x-fast-lint-open/0" },
      anyOf: [{ $ref: "#/C" }, { $ref: "#/x-fast-lint-open/0" }],
    })
  })
})

describe("more edges", () => {
  it("composition: an optional distinguishing property alone", () => {
    const doc = oas30({
      O: { oneOf: [{ properties: { kind: { enum: ["a"] } } }, { properties: { kind: { enum: ["b"] } } }] },
    })
    expect(run(noIllogicalCompositionKeywords, doc)).toEqual([
      "/components/schemas/O/oneOf Schemas in `oneOf` must be mutually exclusive. Found overlapping schemas: schema at position 1 and schema at position 2. Add `kind` to `required` in every schema; an optional property cannot distinguish the schemas. (key)",
    ])
  })

  it("required: a composed reference met twice, defining other properties", () => {
    const doc = oas31({
      M: { $ref: "#/components/schemas/N", properties: { y: {} } },
      N: { type: "object" },
      S: { required: ["x"], allOf: [{ $ref: "#/components/schemas/M" }, { $ref: "#/components/schemas/M" }] },
    })
    expect(run(noRequiredSchemaPropertiesUndefined, doc)).toEqual([
      "/components/schemas/S/required/0 Required property 'x' is not defined.",
    ])
  })

  it("example objects that are not objects; a referenced native example value; headers of 2.0", () => {
    const doc = oas30(
      { S: { type: "object", additionalProperties: false } },
      {
        "/a": {
          get: {
            responses: {
              "200": {
                description: "",
                content: {
                  "a/b": {
                    schema: { $ref: "#/components/schemas/S" },
                    example: { $ref: "#/components/examples/E/value" },
                  },
                },
              },
            },
          },
        },
      },
      {
        components: {
          schemas: { S: { type: "object", additionalProperties: false } },
          examples: { E: { value: { x: 1 } }, bad: "x" },
        },
      },
    )
    expect(run(validMediaExample, doc)).toEqual([
      '/paths//a/get/responses/200/content/a/b/example Property "x" is not expected to be here',
    ])
    expect(run(validMediaExample, doc, { ...REDOCLY, facets: ["media-type"] })).toEqual([
      "/components/examples/E/value/x Example value must conform to the schema: must NOT have additional properties `x`. (key) </paths//a/get/responses/200/content/a/b>",
    ])
    const swagger = {
      swagger: "2.0",
      info: { title: "t", version: "1" },
      paths: {
        "/a": { get: { responses: { "200": { description: "", headers: { H: { type: "integer", example: "x" } } } } } },
      },
    }
    expect(run(validMediaExample, swagger, { facets: ["header"] })).toEqual([])
  })
})

describe("example rules", () => {
  it("media items without examples, schemas or a request/response place", () => {
    const doc = oas30(
      {},
      {
        "/a": {
          get: {
            parameters: [{ name: "p", in: "query", content: { "a/b": { schema: { type: "integer" }, example: "x" } } }],
            responses: {
              "200": {
                description: "",
                headers: { H: { content: { "a/b": { schema: { type: "integer" }, example: "h" } } } },
                content: { "a/b": { schema: { type: "integer" }, examples: [] }, "c/d": { example: 1 } },
              },
            },
          },
        },
      },
      {
        components: {
          schemas: {},
          mediaTypes: {},
          headers: { X: { content: { "a/b": { schema: { type: "integer" }, example: "z" } } } },
        },
      },
    )
    expect(run(validMediaExample, doc, { ...REDOCLY, facets: ["media-type"] })).toEqual([
      "/paths//a/get/parameters/0/content/a/b/example Example value must conform to the schema: type must be integer. </paths//a/get/parameters/0/content/a/b>",
      "/paths//a/get/responses/200/headers/H/content/a/b/example Example value must conform to the schema: type must be integer. </paths//a/get/responses/200/headers/H/content/a/b>",
    ])
    expect(run(validMediaExample, doc, { facets: ["media-type"] })).toEqual([
      '/paths//a/get/parameters/0/content/a/b/example "example" property type must be integer',
      '/paths//a/get/responses/200/headers/H/content/a/b/example "example" property type must be integer',
      '/components/headers/X/content/a/b/example "example" property type must be integer',
    ])
    const swagger = {
      swagger: "2.0",
      info: { title: "t", version: "1" },
      paths: {
        "/a": {
          get: {
            parameters: [{ name: "q", in: "query", type: "string" }],
            responses: { "200": { description: "", examples: {} } },
          },
        },
      },
    }
    expect(run(validMediaExample, swagger)).toEqual([])
    const message = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: { c: { publish: { message: { payload: {} } } } },
    }
    expect(run(validMediaExample, message)).toEqual([])
  })

  it("additional properties reported on their key; AsyncAPI 3 payloads", () => {
    const doc = oas31({ S: { type: "object", additionalProperties: false, examples: [{ x: 1 }] } })
    expect(run(validSchemaExample, doc, REDOCLY)).toEqual([
      "/components/schemas/S/examples/0/x Example value must conform to the schema: must NOT have additional properties `x`. (key) </components/schemas/S>",
    ])
    const v3 = {
      asyncapi: "3.0.0",
      info: { title: "t", version: "1" },
      components: {
        messages: {
          M: {
            payload: {
              schemaFormat: "application/schema+json;version=draft-07",
              schema: { type: "string", examples: [1] },
            },
          },
        },
      },
    }
    expect(run(validSchemaExample, v3, { facets: ["payload-examples"] })).toEqual([
      '/components/messages/M/payload/schema/examples/0 "0" property type must be string',
    ])
  })
})
