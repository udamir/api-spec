import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../../test/native-api-support.ts"
import { API_RULES } from "./registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const problem = { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } }

const doc = openapi("3.1.0", {
  paths: {
    "/a": {
      get: {
        responses: {
          "200": {
            description: "x",
            headers: { "X-Request-Id": {} },
            content: { "a/json": { schema: { type: "object", properties: { id: {} } } } },
          },
          "201": {
            description: "x",
            content: { "a/json": { schema: { $ref: "#/components/schemas/Thing" }, itemSchema: { type: "object" } } },
          },
          "413": {
            description: "x",
            content: {
              "application/problem+json": {
                schema: {
                  allOf: [
                    { $ref: "#/components/schemas/Plain" },
                    { $ref: "#/components/schemas/Plain" },
                    { $ref: "#/nowhere" },
                  ],
                },
              },
            },
          },
          "414": {
            description: "x",
            content: {
              "application/problem+json": {
                schema: {
                  allOf: [{ $ref: "#/components/schemas/Composed2" }, { $ref: "#/components/schemas/Composed2" }],
                },
              },
            },
          },
          "415": {
            description: "x",
            content: {
              "application/problem+json": {
                schema: { $ref: "#/components/schemas/Plain", properties: { type: {}, title: {} } },
              },
            },
          },
          "204": { description: "x", content: { "a/json": { schema: { type: "object" } } } },
          "400": { $ref: "#/components/responses/Bad" },
          "401": { description: "x", content: problem },
          "403": { description: "x", content: { "application/problem+json": {} } },
          "404": { description: "x", content: { "application/problem+json": { schema: "" } } },
          "405": { description: "x", content: { "application/problem+json": { $ref: "#/components/mediaTypes/P" } } },
          "406": { description: "x", content: { "application/problem+json": { schema: { $ref: "#/nowhere" } } } },
          "407": { $ref: "#/nowhere" },
          "409": {
            description: "x",
            content: { "application/problem+json": { schema: { title: "t", properties: { type: {} } } } },
          },
          "410": { description: "x", content: { "application/problem+json": "not a media type" } },
          "411": {
            description: "x",
            content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Composed" } } },
          },
          "412": {
            description: "x",
            content: {
              "application/problem+json": {
                schema: {
                  allOf: [{ $ref: "#/components/schemas/Composed" }, { $ref: "#/components/schemas/Composed" }],
                },
              },
            },
          },
          "202": { description: "x", content: { "a/json": { $ref: "#/nowhere" } } },
          default: { description: "x" },
        },
      },
    },
  },
  components: {
    responses: { Bad: { description: "bad" } },
    schemas: {
      Thing: { type: "object" },
      Problem: { allOf: [{ properties: { type: {} } }] },
      Composed: { $ref: "#/components/schemas/Hop" },
      Hop: { $ref: "#/components/schemas/Final", properties: { title: {} } },
      Final: { properties: { type: {} } },
      Plain: { properties: {} },
      Composed2: { $ref: "#/components/schemas/Hop2" },
      Hop2: { $ref: "#/components/schemas/Plain", "x-note": 1 },
      Sibling: { $ref: "#/components/schemas/Plain", properties: { type: {}, title: {} } },
    },
    mediaTypes: { P: { schema: { type: "object" } } },
  },
})

describe("operation-4xx-problem-details-rfc7807", () => {
  it("checks 4xx responses for problem details", () => {
    expect(runBoth(rule("operation-4xx-problem-details-rfc7807"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/components/responses/Bad@key Response \`4xx\` must have content-type \`application/problem+json\`.",
          "/components/schemas/Problem@key SchemaProperties object should contain \`title\` field.",
          "/paths//a/get/responses/403/content/application/problem+json/schema@key MediaType object should contain \`schema\` field.",
          "/paths//a/get/responses/404/content/application/problem+json/schema@key MediaType object \`schema\` must be non-empty string.",
          "/components/mediaTypes/P/schema@key SchemaProperties object should contain \`type\` field.",
          "/components/mediaTypes/P/schema@key SchemaProperties object should contain \`title\` field.",
          "/paths//a/get/responses/409/content/application/problem+json/schema/properties/title@key SchemaProperties object should contain \`title\` field.",
          "/paths//a/get/responses/413/content/application/problem+json/schema@key SchemaProperties object should contain \`type\` field.",
          "/paths//a/get/responses/413/content/application/problem+json/schema@key SchemaProperties object should contain \`title\` field.",
          "/paths//a/get/responses/414/content/application/problem+json/schema@key SchemaProperties object should contain \`type\` field.",
          "/paths//a/get/responses/414/content/application/problem+json/schema@key SchemaProperties object should contain \`title\` field.",
        ],
        "redocly": [
          "/components/responses/Bad@key Response \`4xx\` must have content-type \`application/problem+json\`.",
          "/components/schemas/Problem@key SchemaProperties object should contain \`title\` field.",
          "/paths//a/get/responses/403/content/application/problem+json/schema@key MediaType object should contain \`schema\` field.",
          "/paths//a/get/responses/404/content/application/problem+json/schema@key MediaType object \`schema\` must be non-empty string.",
          "/components/mediaTypes/P/schema@key SchemaProperties object should contain \`type\` field.",
          "/components/mediaTypes/P/schema@key SchemaProperties object should contain \`title\` field.",
          "/paths//a/get/responses/409/content/application/problem+json/schema/properties/title@key SchemaProperties object should contain \`title\` field.",
          "/paths//a/get/responses/413/content/application/problem+json/schema@key SchemaProperties object should contain \`type\` field.",
          "/paths//a/get/responses/413/content/application/problem+json/schema@key SchemaProperties object should contain \`title\` field.",
          "/paths//a/get/responses/414/content/application/problem+json/schema@key SchemaProperties object should contain \`type\` field.",
          "/paths//a/get/responses/414/content/application/problem+json/schema@key SchemaProperties object should contain \`title\` field.",
        ],
      }
    `)
  })
})

describe("response-contains-header", () => {
  it("reports configured headers missing from responses, by code and range", () => {
    const options = { names: { "200": ["x-request-id", "ETag"], "4xx": ["x-error"], "2XX": ["x-range"] } }
    expect(runNative(rule("response-contains-header"), doc, { options })).toMatchInlineSnapshot(`
      [
        "/paths//a/get/responses/200/headers@key Response object must contain a "ETag" header.",
        "/paths//a/get/responses/201/headers@key Response object must contain a "x-range" header.",
        "/paths//a/get/responses/202/headers@key Response object must contain a "x-range" header.",
        "/paths//a/get/responses/204/headers@key Response object must contain a "x-range" header.",
        "/components/responses/Bad/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/401/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/403/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/404/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/405/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/406/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/409/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/410/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/411/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/412/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/413/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/414/headers@key Response object must contain a "x-error" header.",
        "/paths//a/get/responses/415/headers@key Response object must contain a "x-error" header.",
      ]
    `)
  })

  it("reports nothing without names", () => {
    expect(runBoth(rule("response-contains-header"), doc)).toEqual({ native: [], redocly: [] })
  })
})

describe("response-contains-property", () => {
  it("checks the first schema level of each media type (not 204)", () => {
    const options = { names: { "2XX": ["id", 3], "204": ["id"] } }
    expect(runNative(rule("response-contains-property"), doc, { options })).toMatchInlineSnapshot(`
      [
        "/components/schemas/Thing/properties@key Response object must contain a top-level "id" property.",
        "/paths//a/get/responses/201/content/a/json/itemSchema/properties@key Response object must contain a top-level "id" property.",
      ]
    `)
  })

  it("checks the response schema in OpenAPI 2.0", () => {
    const swagger = openapi("2.0", {
      paths: {
        "/a": {
          get: {
            responses: {
              "200": { description: "x", schema: { type: "object" } },
              "201": { description: "x" },
              "202": { $ref: "#/responses/Missing" },
              "203": { description: "x", schema: { $ref: "#/definitions/Missing" } },
            },
          },
        },
      },
    })
    expect(runNative(rule("response-contains-property"), swagger, { options: { names: { "2xx": ["id"] } } }))
      .toMatchInlineSnapshot(`
      [
        "/paths//a/get/responses/200/schema/properties@key Response object must contain a top-level "id" property.",
      ]
    `)
  })
})
