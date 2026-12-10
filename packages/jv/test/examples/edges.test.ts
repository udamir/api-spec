// Edges of the example engine: pointers and references that cannot be followed, how values print, Example Objects
// with `dataValue`, sites without schemas or a request/response side, primitive roots and members.

import { describe, expect, it } from "vite-plus/test"
import { typeSchema } from "../../src/examples/graphapi.ts"
import { holdsExamples } from "../../src/examples/items.ts"
import { pointerToPath, quote, resolveRef, targetPath, templateText } from "../../src/examples/json.ts"
import { redoclyProblem } from "../../src/examples/redocly-errors.ts"
import { messageExampleResults } from "../../src/examples/spectral-asyncapi.ts"
import { scopeKey } from "../../src/examples/spectral-items.ts"
import { standaloneHost } from "../../src/examples/spectral-schema.ts"
import { exampleSites } from "../../src/examples/table-more.ts"
import { exampleValidator } from "../../src/examples/validator.ts"

describe("pointers and references", () => {
  it("decodes fragment pointers as @stoplight/json does", () => {
    expect(() => pointerToPath("a")).toThrow(URIError)
    expect(() => pointerToPath("#a")).toThrow(URIError)
    expect(pointerToPath("#")).toEqual([])
    expect(pointerToPath("#/a~1b/%25/%E0%A4%A/c~0")).toEqual(["a/b", "%", "%E0%A4%A", "c~"])
    expect([targetPath("x.yaml#/a"), targetPath("#a")]).toEqual([undefined, undefined])
  })

  it("ends unresolved on external, missing and endless chains", () => {
    const root = { a: { $ref: "#/b" }, b: { $ref: "#/a" }, c: { $ref: "x.yaml" } }
    expect(resolveRef(root, root.a).value).toBeUndefined()
    expect(resolveRef(root, root.c).value).toBeUndefined()
    expect(resolveRef(root, { $ref: "#/nope" }).path).toBeUndefined()
  })

  it("prints values as messages name them", () => {
    expect(templateText([1, null, [undefined, "a"], { a: 1 }])).toBe("1,,,a,[object Object]")
    expect(quote("x".repeat(70))).toBe(`"${"x".repeat(59)}…"`)
    expect(quote(Array.from({ length: 40 }, () => 1))).toMatch(/…$/)
    expect([quote(1), quote(undefined)]).toEqual(["1", "undefined"])
  })

  it("suggests enum values as scalars or JSON text", () => {
    const error = {
      instancePath: "",
      schemaPath: "",
      keyword: "enum",
      params: { allowedValues: [null, { a: 1 }] },
      message: "m",
    }
    expect(redoclyProblem(error).suggest).toEqual([null, '{"a":1}'])
  })

  it("names the request and response prefixes of oasExample's memo key", () => {
    expect([
      scopeKey(["components", "requestBodies"]),
      scopeKey(["responses", "r"]),
      scopeKey(["components", "responses", "r"]),
      scopeKey(["x"]),
    ]).toEqual(["q", "r", "s", ""])
  })
})

describe("sites and items", () => {
  const root = {
    openapi: "3.2.0",
    paths: {
      "/a": {
        get: {
          requestBody: { $ref: "#/components/requestBodies/B" },
          parameters: [
            { name: "n", in: "query", example: 1 },
            { name: "s", in: "query", schema: { type: "string" } },
          ],
          responses: {
            201: { content: { "c/d": 1 } },
            200: { content: { "a/b": { schema: { type: "integer" }, examples: { d: { dataValue: "x" } } } } },
          },
        },
      },
      "/b": 1,
    },
    components: {
      examples: { E: { value: "v" } },
      schemas: { S: { type: "integer", example: { $ref: "#/components/examples/E/value" } } },
    },
  }

  it("Example Objects with `dataValue`; parameters without schemas; referenced and missing values", () => {
    const native = exampleValidator(root, { semantics: "native", version: "oas3_2" })
    const sites = exampleSites(root, "oas3_2")
    const results = sites.flatMap((site) => native.validateSite(site.kind, site.value, site.at, site.scope))
    expect(results.map((r) => `${r.path.join("/")} ${r.message}`)).toEqual([
      'paths//a/get/responses/200/content/a/b/examples/d/dataValue Example does not match the schema: "dataValue" property type must be integer',
      'components/schemas/S/example Example does not match the schema: "example" property type must be integer',
    ])
    const missing = {
      schema: "/components/schemas/S",
      value: { $ref: "#/nope" },
      at: ["v"],
      scope: null,
      member: "example",
    } as const
    expect(native.validate(missing).map((r) => r.message)).toEqual([
      'Example does not match the schema: "v" is missing',
    ])
    const spectral = exampleValidator(root, { semantics: "spectral", version: "oas3_2" })
    expect(
      spectral.validateSite("oas:Schema", root.components.schemas.S, ["components", "schemas", "S"], null),
    ).toHaveLength(1)
  })

  it("Redocly's items: no side, no schema, references that do not resolve, examples that are not a map", () => {
    const redocly = exampleValidator(root, { semantics: "redocly", version: "oas3_2" })
    const media = { schema: { type: "integer" }, example: 1 }
    expect(redocly.itemsAt("oas:MediaType", media, ["m"], null)).toEqual([])
    expect(redocly.itemsAt("oas:MediaType", { example: 1 }, ["m"], "request")).toEqual([])
    expect(redocly.itemsAt("oas:MediaType", { schema: {}, example: { $ref: "#/nope" } }, ["m"], "request")).toEqual([])
    expect(redocly.itemsAt("oas:MediaType", { schema: {}, examples: [] }, ["m"], "request")).toEqual([])
    expect(redocly.itemsAt("oas:Parameter", { example: 1 }, ["p"], null)).toEqual([])
    expect(redocly.itemsAt("oas:Schema", { type: "string", nullable: true, example: null }, ["s"], null)).toEqual([])
    expect(redocly.itemsAt("oas:Schema", { nullable: true, example: null }, ["s"], null)).toHaveLength(1)
  })

  it("native items by version: no 2.0 parameters or headers, 2.0 responses only, responses without schemas", () => {
    const swagger = exampleValidator({ swagger: "2.0" }, { semantics: "native", version: "oas2" })
    const holder = { schema: { type: "string" }, example: 1 }
    expect(swagger.itemsAt("oas:Parameter", holder, ["p"], "request")).toEqual([])
    expect(swagger.itemsAt("oas:Header", holder, ["h"], "response")).toEqual([])
    expect(swagger.itemsAt("oas:Response", { examples: { "a/b": 1 } }, ["r"], "response")).toEqual([])
    const openapi = exampleValidator(root, { semantics: "native", version: "oas3_0" })
    expect(openapi.itemsAt("oas:Response", { schema: {}, examples: { "a/b": 1 } }, ["r"], "response")).toEqual([])
  })

  it("roots and members that are not objects", () => {
    expect(exampleSites(1, "oas3_0")).toEqual([])
    expect(exampleSites({ arazzo: "1.0.0", workflows: {} }, "arazzo1")).toEqual([])
    expect(typeSchema(1)).toEqual({})
    expect(messageExampleResults({ examples: ["x"] }, ["m"], standaloneHost())).toEqual([])
    const array = exampleValidator([], { semantics: "spectral", version: "oas3_1" })
    expect(array.validateSite("oas:Schema", { example: 1 }, [], null)).toEqual([])
  })
})

describe("sites that can hold examples", () => {
  it("need one of the members examples come from", () => {
    expect(holdsExamples("oas:Schema", { type: "string" })).toBe(false)
    expect(holdsExamples("oas:Schema", { "x-example": 1 })).toBe(true)
    expect(holdsExamples("oas:MediaType", { schema: {}, examples: {} })).toBe(true)
    expect(holdsExamples("gql:Argument", [])).toBe(false)
  })
})
