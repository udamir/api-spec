// The example validator standalone: the items of every site kind per semantics, a whole site, one example, the memo
// per source location, and the formats without a vendor rule (Arazzo inputs, GraphAPI defaults).

import { describe, expect, it } from "vite-plus/test"
import { exampleSites } from "../../src/examples/sites/sites.ts"
import type { ExampleResult, ExampleValidatorOptions, ExampleVersion, Semantics } from "../../src/examples/types.ts"
import { exampleValidator, validateExample } from "../../src/examples/validator.ts"

const brief = (results: readonly ExampleResult[]): string[] =>
  results.map((r) => `${r.path.join("/")} ${r.message}${r.onKey ? " (key)" : ""}${r.kind === "errored" ? " !" : ""}`)

/** Every site of the built-in table validated: the results of a document. */
const lint = (root: unknown, options: ExampleValidatorOptions): string[] => {
  const validator = exampleValidator(root, options)
  return exampleSites(root, options.version).flatMap((site) =>
    brief(validator.validateSite(site.kind, site.value, site.at, site.scope)),
  )
}

const pet = {
  type: "object",
  required: ["id", "name"],
  properties: { id: { type: "integer", readOnly: true }, name: { type: "string" }, w: { writeOnly: true } },
}

const oas30 = () => ({
  openapi: "3.0.3",
  paths: {
    "/a": {
      parameters: [{ name: "q", in: "query", schema: { type: "integer" }, example: "x" }],
      post: {
        parameters: [
          { name: "h", in: "header", schema: { type: "integer" }, examples: { a: { value: "y" }, b: { $ref: "#/x" } } },
          { $ref: "#/components/parameters/P" },
        ],
        requestBody: {
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/Pet" },
              examples: {
                one: { value: { id: 1, name: "a", extra: 1 } },
                two: { $ref: "#/components/examples/Two" },
                ext: { externalValue: "x" },
              },
            },
          },
        },
        responses: {
          200: {
            headers: { H: { schema: { type: "string" }, example: 1 } },
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: { w: 1 } } },
          },
          201: { $ref: "#/components/responses/R" },
        },
        callbacks: {
          cb: { "{$url}": { post: { requestBody: { content: { "a/b": { schema: pet, example: {} } } } } } },
        },
      },
    },
  },
  webhooks: { hook: { post: { responses: { 200: { content: { "a/b": { schema: pet, example: { id: 1 } } } } } } } },
  components: {
    schemas: {
      Pet: pet,
      Num: { type: "number", example: "n", default: 1, examples: [1] },
      Ref: { $ref: "#/components/schemas/Num" },
      Bad: { type: "string", minimum: "x", example: "s" },
    },
    examples: { Two: { value: { name: 2 } } },
    parameters: { P: { name: "p", in: "query", schema: { type: "string" }, example: 1 } },
    headers: { X: { schema: { type: "string" }, example: 2 } },
    requestBodies: { B: { content: { "a/b": { schema: { type: "string" }, example: 3 } } } },
    responses: { R: { description: "", content: { "a/b": { schema: { type: "string" }, example: 4 } } } },
    pathItems: { I: { get: { parameters: [{ name: "i", in: "query", schema: { type: "string" }, example: 5 }] } } },
  },
})

const oas2 = () => ({
  swagger: "2.0",
  paths: {
    "/a": {
      get: {
        parameters: [{ name: "b", in: "body", schema: { type: "string", example: 1 } }],
        responses: { 200: { schema: { type: "integer" }, examples: { "application/json": "x" } } },
      },
    },
  },
  definitions: { D: { type: "string", "x-nullable": true, example: 1, "x-example": null } },
  parameters: { P: { name: "p", in: "body", schema: { type: "string", example: 2 } } },
  responses: { R: { description: "", schema: { type: "string" }, examples: { "a/b": 3 } } },
})

describe("example validator on OpenAPI", () => {
  it.each(["native", "spectral", "redocly"] as const)("validates every site of a 3.0 document: %s", (semantics) => {
    expect(lint(oas30(), { semantics, version: "oas3_0" })).toMatchSnapshot()
  })

  it.each(["native", "spectral", "redocly"] as const)("validates every site of a 2.0 document: %s", (semantics) => {
    expect(lint(oas2(), { semantics, version: "oas2" })).toMatchSnapshot()
  })

  it("closes objects natively through a copy and for Redocly through a view", () => {
    expect(lint(oas30(), { semantics: "native", version: "oas3_1", closed: true })).toMatchSnapshot()
    expect(lint(oas30(), { semantics: "redocly", version: "oas3_2", closed: true })).toMatchSnapshot()
    const open = lint(oas30(), { semantics: "redocly", version: "oas3_0", closed: false })
    expect(open.some((line) => line.includes("extra"))).toBe(false)
  })

  it("validates OpenAPI 3.1 documents with their declared dialect", () => {
    const doc = { ...oas30(), openapi: "3.1.0", jsonSchemaDialect: "http://json-schema.org/draft-07/schema#" }
    expect(lint(doc, { semantics: "spectral", version: "oas3_1" })).toMatchSnapshot()
    expect(lint({ ...doc, jsonSchemaDialect: "x" }, { semantics: "spectral", version: "oas3_2" })).toMatchSnapshot()
  })

  it("shares one validator per document and options, and validates a shared value once", () => {
    const doc = oas30()
    const options = { semantics: "native", version: "oas3_0" } as const
    const validator = exampleValidator(doc, options)
    expect(exampleValidator(doc, options)).toBe(validator)
    expect(exampleValidator(doc, { ...options, closed: true })).not.toBe(validator)
    const value = { id: "x" }
    const item = { schema: "/components/schemas/Pet", value, scope: null, member: "example", shared: true } as const
    const first = validator.validate({ ...item, at: ["a", "example"] })
    const second = validator.validate({ ...item, at: ["b", "example"] })
    expect(brief(second)).toEqual(brief(first).map((line) => line.replace(/^a\//, "b/")))
    expect(brief(validator.validate({ ...item, at: [] }))).toMatchSnapshot()
    expect((validator as unknown as { memo: { hits: number } }).memo.hits).toBe(1)
  })

  it("validates one example in a document", () => {
    const doc = oas30()
    expect(
      brief(validateExample(doc, ["components", "schemas", "Num"], "n", { semantics: "spectral", version: "oas3_0" })),
    ).toEqual([" Value type must be number"])
    expect(
      validateExample(
        doc,
        "/components/schemas/Pet",
        { w: 1 },
        {
          semantics: "redocly",
          version: "oas3_0",
          scope: "response",
          at: ["e"],
        },
      ).map((r) => r.message),
    ).toContain("Example value must conform to the schema: `w` property must NOT be present in response context.")
  })

  it("finds no items on sites that are not objects or hold no examples", () => {
    const validator = exampleValidator(oas30(), { semantics: "spectral", version: "oas3_0" })
    expect(validator.itemsAt("oas:MediaType", 1, [], null)).toEqual([])
    expect(validator.validateSite("oas:MediaType", { schema: {} }, ["m"], null)).toEqual([])
    expect(validator.validateSite("oas:MediaType", { schema: {}, example: 1 }, ["nowhere"], null)).toEqual([])
  })
})

const asyncapi = (version: string) => ({
  asyncapi: version,
  channels: {
    c: {
      parameters: { p: { schema: { type: "string" } } },
      subscribe: {
        message: {
          oneOf: [
            {
              payload: { type: "object", required: ["a"], examples: [{}], default: 1 },
              headers: { type: "object", properties: { h: { type: "integer" } } },
              examples: [{ payload: {}, headers: { h: "x" } }, { payload: { a: 1 } }],
            },
            {
              schemaFormat: "application/vnd.apache.avro;version=1.9.0",
              payload: { type: "x" },
              examples: [{ payload: 1 }],
            },
          ],
        },
      },
      messages: {
        m: { payload: { schemaFormat: "application/schema+json;version=draft-07", schema: { type: "string" } } },
      },
    },
  },
  components: {
    schemas: { S: { type: "string", examples: [1], default: 2, example: 3 } },
    messages: { M: { payload: { type: "string" }, examples: [{ payload: 1 }] }, R: { $ref: "#/x" } },
  },
})

describe("example validator on AsyncAPI, Arazzo and GraphAPI", () => {
  it.each([
    ["async2", "2.6.0"],
    ["async3", "3.0.0"],
  ] as const)("validates messages and schemas: %s", (version, text) => {
    for (const semantics of ["native", "spectral", "redocly"] as Semantics[])
      expect([semantics, lint(asyncapi(text), { semantics, version })]).toMatchSnapshot()
  })

  it("validates Arazzo inputs' examples and defaults", () => {
    const doc = {
      arazzo: "1.0.1",
      workflows: [
        {
          workflowId: "w",
          inputs: {
            type: "object",
            properties: { n: { type: "integer", default: "x" } },
            examples: [{ n: 1 }, { n: "y" }],
          },
        },
      ],
      components: { inputs: { I: { type: "string", examples: [1] } } },
    }
    expect(lint(doc, { semantics: "native", version: "arazzo1" })).toMatchSnapshot()
  })

  it("validates GraphAPI argument and input field defaults against their types", () => {
    const doc = {
      graphapi: "1.0",
      queries: {
        q: {
          args: {
            a: { type: "Int", default: "x" },
            b: { type: "list", items: { type: "String", nonNull: true }, default: "one" },
            c: { $ref: "#/components/enums/Color", nonNull: true, default: "BLUE" },
            d: { $ref: "#/components/inputObjects/In", default: { name: 1 } },
            e: { type: "Custom", default: { any: 1 } },
            f: { type: "Float", default: null },
            g: { type: "Boolean" },
            h: 1,
          },
          $ref: "#/components/objects/O",
        },
      },
      components: {
        enums: { Color: { type: "enum", values: { RED: {} } } },
        scalars: { Custom: { type: "scalar" } },
        inputObjects: {
          In: { type: "input", properties: { name: { type: "String", nonNull: true }, n: { type: "ID", default: 1 } } },
        },
        objects: { O: { methods: { m: { args: { x: { type: "Int", nonNull: true, default: 2_147_483_648 } } } } } },
        interfaces: { I: { methods: { m: { args: { y: { type: "Int", default: 1 } } } } } },
        directives: { d: { args: { r: { type: "String", default: 1 } } } },
      },
    }
    for (const semantics of ["native", "spectral", "redocly"] as Semantics[])
      expect([semantics, lint(doc, { semantics, version: "graphapi1" as ExampleVersion })]).toMatchSnapshot()
  })
})

describe("the memo per source location", () => {
  it("validates a component example referenced from several sites once per schema and scope", () => {
    const media = { schema: { $ref: "#/components/schemas/S" }, examples: { e: { $ref: "#/components/examples/E" } } }
    const doc = {
      openapi: "3.0.3",
      paths: {
        "/a": {
          post: { requestBody: { content: { "a/b": media } }, responses: { 200: { content: { "a/b": media } } } },
        },
        "/b": { post: { requestBody: { content: { "a/b": media } } } },
      },
      components: {
        schemas: { S: { type: "object", properties: { n: { type: "integer" } } } },
        examples: { E: { value: { n: "x", extra: 1 } } },
      },
    }
    for (const semantics of ["native", "redocly"] as const) {
      const results = lint(doc, { semantics, version: "oas3_0" })
      const validator = exampleValidator(doc, { semantics, version: "oas3_0" })
      expect([semantics, results, (validator as unknown as { memo: { hits: number } }).memo.hits]).toMatchSnapshot()
    }
  })

  it("keys Redocly's outcomes by the pointer when the schema there is not an object", () => {
    const doc = { openapi: "3.1.0", components: { schemas: { T: true } } }
    const redocly = exampleValidator(doc, { semantics: "redocly", version: "oas3_1" })
    const item = {
      schema: "/components/schemas/T",
      value: { a: 1 },
      at: ["x"],
      scope: null,
      member: "example",
      shared: true,
    } as const
    expect([redocly.validate(item), redocly.validate({ ...item, at: ["y"] })]).toEqual([[], []])
    expect((redocly as unknown as { memo: { hits: number } }).memo.hits).toBe(1)
  })
})
