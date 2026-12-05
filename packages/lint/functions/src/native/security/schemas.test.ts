import { describe, expect, it } from "vite-plus/test"
import { oas2, oas3 } from "../../../test/native-meta-support.ts"
import {
  arrayLimit,
  constrainedAdditionalProperties,
  constrainedUnevaluatedProperties,
  integerFormat,
  integerLimit,
  noAdditionalProperties,
  noUnevaluatedProperties,
  run,
  stringLimit,
  stringRestricted,
} from "../../../test/security-tree.ts"

const schemas = {
  List: { type: "array", items: { type: "string", maxLength: 3, format: "uuid" } },
  Bounded: { type: "array", maxItems: 2, items: { type: "string", enum: ["a"] } },
  Name: { type: ["string", "null"], pattern: "^a" },
  Count: { type: "integer", minimum: 0, format: "int32" },
  Exclusive: { type: "integer", exclusiveMinimum: 0, exclusiveMaximum: 10, format: "uint8" },
  Free: { type: "integer" },
  Open: { type: "object", additionalProperties: true },
  Map: { type: "object", additionalProperties: { type: "string", const: "x" } },
  Closed: { type: "object", additionalProperties: false, unevaluatedProperties: { type: "string", const: "x" } },
  Capped: { type: "object", maxProperties: 3, additionalProperties: {}, unevaluatedProperties: true },
}

const in31 = oas3({ components: { schemas } }, "3.1.0")
const in30 = oas3({ components: { schemas } })
const request = oas3({
  paths: {
    "/a": {
      post: {
        requestBody: { content: { "a/b": { schema: { type: "array", items: { type: "string" } } } } },
        responses: { "200": { description: "x", content: { "a/b": { schema: { type: "array" } } } } },
      },
    },
  },
})

const pointers = (lines: string[]): string[] => lines.map((line) => line.slice(0, line.indexOf(" ")))

describe("array and string limits", () => {
  it("array-limit and string-limit", () => {
    expect(run(arrayLimit, in31)).toEqual(['/components/schemas/List Array schema has no "maxItems"'])
    expect(run(stringLimit, in31)).toEqual([
      '/components/schemas/Name String schema has no "maxLength", "enum" or "const"',
    ])
  })

  it("direction: request (vacuum's pin)", () => {
    expect(pointers(run(arrayLimit, request))).toEqual([
      "/paths/~1a/post/requestBody/content/a~1b/schema",
      "/paths/~1a/post/responses/200/content/a~1b/schema",
    ])
    expect(pointers(run(arrayLimit, request, { options: { direction: "request" } }))).toEqual([
      "/paths/~1a/post/requestBody/content/a~1b/schema",
    ])
    expect(arrayLimit.pins).toEqual({ vacuum: { direction: "request" } })
    expect(() => run(arrayLimit, request, { options: { direction: "up" } })).toThrow(
      '"direction" must be "all" or "request"',
    )
  })

  it("string-restricted, 2.0 parameters included", () => {
    expect(run(stringRestricted, in31)).toEqual([])
    const swagger = oas2({ paths: { "/a": { get: { parameters: [{ name: "q", in: "query", type: "string" }] } } } })
    expect(run(stringRestricted, swagger)).toEqual([
      '/paths/~1a/get/parameters/0 String schema has no "format", "pattern", "enum" or "const"',
    ])
  })
})

describe("integers", () => {
  it("integer-limit: exclusive bounds as numbers from 3.1", () => {
    expect(run(integerLimit, in31)).toEqual([
      '/components/schemas/Count Integer schema has no "maximum"',
      '/components/schemas/Free Integer schema has neither "minimum" nor "maximum"',
    ])
    expect(pointers(run(integerLimit, in30))).toEqual([
      "/components/schemas/Count",
      "/components/schemas/Exclusive",
      "/components/schemas/Free",
    ])
  })

  it("integer-format: defined, and with `formats` one of them", () => {
    expect(run(integerFormat, in31)).toEqual(['/components/schemas/Free Integer schema has no "format"'])
    expect(run(integerFormat, in31, { options: { formats: ["int32", "int64"] } })).toEqual([
      '/components/schemas/Exclusive Integer schema format "uint8" is not "int32" or "int64"',
      '/components/schemas/Free Integer schema has no "format"',
    ])
  })
})

describe("additional and unevaluated properties", () => {
  it("no-additionalProperties and constrained-additionalProperties", () => {
    expect(run(noAdditionalProperties, in30)).toEqual([
      "/components/schemas/Capped Object schema allows additional properties",
      "/components/schemas/Map Object schema allows additional properties",
      "/components/schemas/Open Object schema allows additional properties",
    ])
    expect(run(constrainedAdditionalProperties, in30)).toEqual([
      '/components/schemas/Map Object schema with "additionalProperties" has no "maxProperties"',
      '/components/schemas/Open Object schema with "additionalProperties" has no "maxProperties"',
    ])
  })

  it("the unevaluatedProperties rules from 3.1", () => {
    expect(run(noUnevaluatedProperties, in30)).toEqual([])
    expect(run(noUnevaluatedProperties, in31)).toEqual([
      "/components/schemas/Capped Object schema allows unevaluated properties",
      "/components/schemas/Closed Object schema allows unevaluated properties",
    ])
    expect(run(constrainedUnevaluatedProperties, in31)).toEqual([
      '/components/schemas/Closed Object schema with "unevaluatedProperties" has no "maxProperties"',
    ])
    expect(run(noUnevaluatedProperties, { info: {} })).toEqual([])
  })
})

const bodies = (version: string) =>
  oas3(
    {
      paths: {
        "/a": {
          post: {
            requestBody: { content: { "a/b": { schema: { $ref: "#/components/schemas/Body" } } } },
            responses: { "200": { description: "x", content: { "a/b": { schema: { type: "object" } } } } },
          },
        },
      },
      components: {
        schemas: {
          Body: {
            properties: {
              plain: { type: "object" },
              closed: { type: "object", additionalProperties: false },
              finite: { type: "object", enum: [{}] },
              fixed: { type: "object", const: {} },
              composed: { allOf: [{ $ref: "#/components/schemas/Part" }, { type: "object" }] },
              late: { type: "object", unevaluatedProperties: false },
            },
          },
          Part: { type: "object" },
        },
      },
    },
    version,
  )

describe("requireFalse (vacuum's pin): object schemas state additionalProperties: false", () => {
  it("reports the request's object schemas without it, with vacuum's exceptions", () => {
    const options = { options: { requireFalse: true, direction: "request" } }
    expect(run(noAdditionalProperties, bodies("3.1.0"), options)).toEqual([
      '/components/schemas/Body Object schema has no "additionalProperties" set to false',
      '/components/schemas/Body/properties/plain Object schema has no "additionalProperties" set to false',
    ])
    expect(run(noAdditionalProperties, bodies("3.0.3"), options)).toEqual([
      '/components/schemas/Body Object schema has no "additionalProperties" set to false',
      '/components/schemas/Body/properties/fixed Object schema has no "additionalProperties" set to false',
      '/components/schemas/Body/properties/late Object schema has no "additionalProperties" set to false',
      '/components/schemas/Body/properties/plain Object schema has no "additionalProperties" set to false',
    ])
    expect(noAdditionalProperties.pins).toEqual({ vacuum: { direction: "request", requireFalse: true } })
    expect(run(noAdditionalProperties, bodies("3.1.0"))).toEqual([])
  })
})
