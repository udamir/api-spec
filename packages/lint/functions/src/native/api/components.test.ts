import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../../test/native-api-support.ts"
import { API_RULES } from "./registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const doc = openapi("3.0.3", {
  security: [{ used: [] }, "not a requirement"],
  paths: {
    "/a": {
      get: {
        parameters: [{ $ref: "#/components/parameters/P" }],
        responses: {
          "200": {
            description: "x",
            content: {
              "a/b": {
                schema: { $ref: "#/components/schemas/Pet" },
                example: { $ref: "#/components/examples/Data" },
                examples: { default: { $ref: "#/components/examples/Used" } },
              },
            },
          },
        },
        "x-ext": { $ref: "#/components/schemas/InExtension" },
      },
    },
  },
  "x-webhooks": { hook: { post: { requestBody: { $ref: "#/components/requestBodies/Hook" } } } },
  components: {
    schemas: {
      Pet: {
        discriminator: {
          propertyName: "kind",
          mapping: { cat: "#/components/schemas/Cat", bad: "#/nowhere", name: "Dog" },
        },
      },
      Cat: { allOf: [{ $ref: "#/components/schemas/Pet" }] },
      Dog: { allOf: [{ $ref: "#/components/schemas/Pet" }] },
      Lonely: {
        type: "string",
        default: { $ref: "#/components/schemas/Default" },
        enum: [{ $ref: "#/components/schemas/Enum" }],
      },
      Alias: { $ref: "#/components/schemas/Target" },
      Target: {},
      Broken: { $ref: "#/nowhere" },
      Default: {},
      Enum: {},
      InExtension: {},
    },
    parameters: { P: { name: "p", in: "query" }, Unused: { name: "u", in: "query" } },
    examples: { Data: {}, Used: {} },
    requestBodies: { Hook: {} },
    links: { L: {} },
    securitySchemes: { used: { type: "http" }, unused: { type: "http" } },
  },
})

describe("no-unused-components", () => {
  it("natively: every map, a `$ref` anywhere counts; under Redocly: its maps, its references", () => {
    expect(runBoth(rule("no-unused-components"), doc)).toMatchSnapshot()
  })

  it("natively by facet", () => {
    expect(runNative(rule("no-unused-components"), doc, { facets: ["securitySchemes"] })).toMatchInlineSnapshot(`
      [
        "/components/securitySchemes/unused@key Security scheme: "unused" is never used.",
      ]
    `)
  })

  it("natively in OpenAPI 2.0 and AsyncAPI", () => {
    const swagger = openapi("2.0", {
      paths: { "/a": { get: { security: [{ key: [] }], parameters: [{ $ref: "#/parameters/P" }] } } },
      definitions: { D: {} },
      parameters: { P: { in: "query", name: "p" } },
      responses: { R: { description: "r" } },
      securityDefinitions: { key: { type: "apiKey" }, other: { type: "basic" } },
    })
    expect(runBoth(rule("no-unused-components"), swagger)).toMatchInlineSnapshot(`
      {
        "native": [
          "/definitions/D@key Component: "D" is never used.",
          "/responses/R@key Component: "R" is never used.",
          "/securityDefinitions/other@key Security scheme: "other" is never used.",
        ],
        "redocly": [],
      }
    `)
    const async3 = {
      asyncapi: "3.0.0",
      info: { title: "t", version: "1" },
      servers: { s: { $ref: "#/components/servers/Used" } },
      components: {
        schemas: { S: {} },
        servers: { Used: {}, Unused: {} },
        securitySchemes: { k: {} },
        messages: { M: {} },
      },
    }
    expect(runNative(rule("no-unused-components"), async3)).toMatchInlineSnapshot(`
      [
        "/components/schemas/S@key Component: "S" is never used.",
        "/components/servers/Unused@key Component: "Unused" is never used.",
        "/components/securitySchemes/k@key Security scheme: "k" is never used.",
      ]
    `)
    const async2 = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      servers: { s: { url: "x", protocol: "p", security: [{ k: [] }] } },
      channels: {},
      components: { securitySchemes: { k: {}, other: {} } },
    }
    expect(runNative(rule("no-unused-components"), async2)).toMatchInlineSnapshot(`
      [
        "/components/securitySchemes/other@key Security scheme: "other" is never used.",
      ]
    `)
  })
})
