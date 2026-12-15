import { describe, expect, it } from "vite-plus/test"
import { oas30, oas31, REDOCLY, run } from "../../../native-c4c-support.ts"
import { validMediaExample } from "../../../../../src/rules/native/schema/examples/media-examples.ts"
import { validSchemaExample } from "../../../../../src/rules/native/schema/examples/schema-examples.ts"

const pet = {
  type: "object",
  required: ["id", "name", "secret"],
  properties: {
    id: { type: "integer", readOnly: true },
    name: { type: "string" },
    secret: { type: "string", writeOnly: true },
    tag: { type: "string", nullable: true },
    email: { type: "string", format: "email" },
    kind: { type: "string", enum: ["a", "b"] },
  },
}

const media = (body: unknown, response: unknown) => ({
  "/a": {
    post: {
      requestBody: { content: { "application/json": body } },
      responses: { "200": { description: "ok", content: { "application/json": response } } },
    },
  },
})

const document = oas30(
  {
    Pet: pet,
    Base: { type: "object", properties: { id: { type: "integer" } }, example: { id: "x", foo: 1 } },
    Combo: { allOf: [{ $ref: "#/components/schemas/Base" }, { type: "object", properties: { extra: {} } }] },
    Alt: { oneOf: [{ $ref: "#/components/schemas/Base" }, { type: "object", properties: { other: {} } }] },
    Bounded: { type: "integer", maximum: 3, exclusiveMaximum: true, minimum: 0, exclusiveMinimum: false, example: 3 },
    Nullable: { type: "string", nullable: true, example: null, default: 1 },
  },
  media(
    { schema: { $ref: "#/components/schemas/Pet" }, example: { name: "x", kind: "c" } },
    {
      schema: { $ref: "#/components/schemas/Pet" },
      examples: {
        one: { value: { id: 1, name: "x", secret: "s", email: "nope" } },
        two: { $ref: "#/components/examples/Two" },
        external: { externalValue: "x" },
        gone: { $ref: "#/components/examples/Gone" },
      },
    },
  ),
  {
    "x-webhooks": {
      hook: { post: { requestBody: { content: { "a/b": { schema: { type: "string" }, example: 1 } } } } },
    },
  },
)
const withExamples = {
  ...(document as Record<string, unknown>),
  components: {
    ...((document as Record<string, unknown>)["components"] as object),
    examples: { Two: { value: { name: 3 } } },
  },
}

describe("valid-schema-example", () => {
  it("natively validates example and default with Spectral's messages, objects open", () => {
    expect(run(validSchemaExample, withExamples)).toEqual([
      '/components/schemas/Base/example/id Example does not match the schema: "id" property type must be integer',
      '/components/schemas/Bounded/example Example does not match the schema: "example" property must be < 3',
      '/components/schemas/Nullable/default Default does not match the schema: "default" property type must be string,null',
    ])
  })

  it("Redocly: example and examples, closed objects, no default, nullable null skipped, `from` the schema", () => {
    expect(run(validSchemaExample, withExamples, REDOCLY)).toEqual([
      "/components/schemas/Base/example/id Example value must conform to the schema: `id` property type must be integer. </components/schemas/Base>",
      "/components/schemas/Base/example/foo Example value must conform to the schema: must NOT have unevaluated properties `foo`. (key) </components/schemas/Base>",
      "/components/schemas/Bounded/example Example value must conform to the schema: must be < 3. </components/schemas/Bounded>",
    ])
  })

  it("open objects with allowAdditionalProperties; examples items at their first index", () => {
    const doc = oas31({ S: { type: "string", examples: [1, "a", 1] } })
    expect(run(validSchemaExample, doc, { ...REDOCLY, options: { allowAdditionalProperties: true } })).toEqual([
      "/components/schemas/S/examples/0 Example value must conform to the schema: type must be string. </components/schemas/S>",
    ])
    expect(run(validSchemaExample, doc)).toEqual([
      '/components/schemas/S/examples/0 Example does not match the schema: "0" property type must be string',
      '/components/schemas/S/examples/2 Example does not match the schema: "2" property type must be string',
    ])
    expect(run(validSchemaExample, doc, { facets: ["example"] })).toEqual([])
  })

  it("natively closes objects with allowAdditionalProperties: false", () => {
    const doc = oas30({ B: { type: "object", properties: { id: {} }, example: { foo: 1 } } })
    expect(run(validSchemaExample, doc, { options: { allowAdditionalProperties: false } })).toEqual([
      '/components/schemas/B/example Example does not match the schema: "example" property must not have unevaluated properties',
    ])
  })

  it("AsyncAPI: schema examples and defaults, payload facets apart", () => {
    const doc = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: { c: { publish: { message: { payload: { type: "string", examples: [1], default: 2 } } } } },
      components: { schemas: { S: { type: "integer", examples: ["x"], default: "y" } } },
    }
    expect(run(validSchemaExample, doc)).toEqual([
      '/channels/c/publish/message/payload/examples/0 Example does not match the schema: "0" property type must be string',
      '/channels/c/publish/message/payload/default Default does not match the schema: "default" property type must be string',
      '/components/schemas/S/examples/0 Example does not match the schema: "0" property type must be integer',
      '/components/schemas/S/default Default does not match the schema: "default" property type must be integer',
    ])
    expect(run(validSchemaExample, doc, { facets: ["payload-examples", "default"] })).toEqual([
      '/channels/c/publish/message/payload/examples/0 Example does not match the schema: "0" property type must be string',
      '/components/schemas/S/default Default does not match the schema: "default" property type must be integer',
    ])
  })
})

describe("keywords next to $ref in native example validation", () => {
  const schemas = {
    S: { type: "string" },
    Short: {
      type: "object",
      properties: { s: { $ref: "#/components/schemas/S", maxLength: 2 } },
      example: { s: "abc" },
    },
  }

  it("are ignored in OpenAPI 3.0 and applied from 3.1 on", () => {
    expect(run(validSchemaExample, oas30(schemas))).toEqual([])
    expect(run(validSchemaExample, oas31(schemas))).toEqual([
      '/components/schemas/Short/example/s Example does not match the schema: "s" property must not have more than 2 characters',
    ])
  })

  it("are ignored in AsyncAPI's draft-07 schemas", () => {
    const doc = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: {},
      components: {
        schemas: { S: { type: "string" }, Short: { ...schemas.Short, example: undefined, examples: [{ s: "abc" }] } },
      },
    }
    expect(run(validSchemaExample, JSON.parse(JSON.stringify(doc)))).toEqual([])
  })
})

describe("valid-media-example", () => {
  it("natively: media types with Spectral's messages, request and response scopes", () => {
    expect(run(validMediaExample, withExamples)).toEqual([
      '/paths//a/post/requestBody/content/application/json/example Example does not match the schema: "example" property must have required property "secret"',
      '/paths//a/post/responses/200/content/application/json/examples/one/value/email Example does not match the schema: "email" property must match format "email"',
      '/components/examples/Two/value Example does not match the schema: "value" property must have required property "id"',
    ])
  })

  it("Redocly media types: closed objects, request/response members, `x-webhooks`, `from` the media type", () => {
    const results = run(validMediaExample, withExamples, { ...REDOCLY, facets: ["media-type", "x-webhooks"] })
    expect(results).toContain(
      "/paths//a/post/responses/200/content/application/json/examples/one/value/secret Example value must conform to the schema: `secret` property must NOT be present in response context. </paths//a/post/responses/200/content/application/json>",
    )
    expect(results).toContain(
      "/x-webhooks/hook/post/requestBody/content/a/b/example Example value must conform to the schema: type must be string. </x-webhooks/hook/post/requestBody/content/a/b>",
    )
    expect(results).toContain(
      '/paths//a/post/requestBody/content/application/json/example/kind Example value must conform to the schema: `kind` property must be equal to one of the allowed values "a", "b". </paths//a/post/requestBody/content/application/json>',
    )
    expect(results).toEqual([
      "/x-webhooks/hook/post/requestBody/content/a/b/example Example value must conform to the schema: type must be string. </x-webhooks/hook/post/requestBody/content/a/b>",
      "/paths//a/post/requestBody/content/application/json/example Example value must conform to the schema: must have required property 'secret'. </paths//a/post/requestBody/content/application/json>",
      '/paths//a/post/requestBody/content/application/json/example/kind Example value must conform to the schema: `kind` property must be equal to one of the allowed values "a", "b". </paths//a/post/requestBody/content/application/json>',
      '/paths//a/post/responses/200/content/application/json/examples/one/value/email Example value must conform to the schema: `email` property must match format "email". </paths//a/post/responses/200/content/application/json>',
      "/paths//a/post/responses/200/content/application/json/examples/one/value/secret Example value must conform to the schema: `secret` property must NOT be present in response context. </paths//a/post/responses/200/content/application/json>",
      "/components/examples/Two/value Example value must conform to the schema: must have required property 'id'. </paths//a/post/responses/200/content/application/json>",
      "/components/examples/Two/value/name Example value must conform to the schema: `name` property type must be string. </paths//a/post/responses/200/content/application/json>",
    ])
  })

  it("parameters and headers", () => {
    const doc = oas30(
      {},
      {
        "/p": {
          parameters: [
            { name: "q", in: "query", schema: { type: "integer" }, example: "x" },
            {
              name: "r",
              in: "query",
              schema: { type: "integer" },
              examples: { a: { value: "y" }, b: { $ref: "#/x" }, c: { dataValue: "z" } },
            },
            { name: "s", in: "query", example: "no schema" },
          ],
          get: {
            responses: { "200": { description: "", headers: { H: { schema: { type: "integer" }, example: "h" } } } },
          },
        },
      },
    )
    expect(run(validMediaExample, doc)).toEqual([
      '/paths//p/parameters/0/example Example does not match the schema: "example" property type must be integer',
      '/paths//p/parameters/1/examples/a/value Example does not match the schema: "value" property type must be integer',
      '/paths//p/parameters/1/examples/c/dataValue Example does not match the schema: "dataValue" property type must be integer',
      '/paths//p/get/responses/200/headers/H/example Example does not match the schema: "example" property type must be integer',
    ])
    expect(run(validMediaExample, doc, { ...REDOCLY, facets: ["parameter"] })).toEqual([
      "/paths//p/parameters/0/example Example value must conform to the schema: type must be integer. </paths//p/parameters/0>",
      "/paths//p/parameters/1/examples/a/value Example value must conform to the schema: type must be integer. </paths//p/parameters/1>",
      "/paths//p/parameters/1/examples/c/dataValue Example value must conform to the schema: type must be integer. </paths//p/parameters/1>",
    ])
    expect(run(validMediaExample, doc, { facets: ["header"] })).toEqual([
      '/paths//p/get/responses/200/headers/H/example Example does not match the schema: "example" property type must be integer',
    ])
  })

  it("OpenAPI 2.0 responses and AsyncAPI 2 messages", () => {
    const swagger = {
      swagger: "2.0",
      info: { title: "t", version: "1" },
      paths: {
        "/a": {
          get: {
            responses: {
              "200": { description: "", schema: { type: "integer" }, examples: { "application/json": "x" } },
            },
          },
        },
      },
    }
    expect(run(validMediaExample, swagger)).toEqual([
      '/paths//a/get/responses/200/examples/application/json Example does not match the schema: "application/json" property type must be integer',
    ])
    const async = {
      asyncapi: "2.6.0",
      info: { title: "t", version: "1" },
      channels: {
        c: {
          publish: {
            message: {
              payload: { type: "string" },
              headers: { type: "object", properties: { h: { type: "integer" } } },
              examples: [{ payload: 1, headers: { h: "x" } }, { name: "none" }],
            },
          },
          subscribe: {
            message: {
              schemaFormat: "application/vnd.apache.avro;version=1.9.0",
              payload: {},
              examples: [{ payload: 1 }],
            },
          },
        },
      },
    }
    expect(run(validMediaExample, async)).toEqual([
      '/channels/c/publish/message/examples/0/payload Example does not match the schema: "payload" property type must be string',
      '/channels/c/publish/message/examples/0/headers/h Example does not match the schema: "h" property type must be integer',
    ])
  })

  it("Redocly: a compile error of the schema and references that cannot be followed", () => {
    const doc = oas31(
      {},
      media(
        { schema: { type: "string", pattern: "(" }, example: "x" },
        { schema: { $ref: "#/components/schemas/Gone" }, example: { $ref: "#/components/examples/Gone" } },
      ),
    )
    expect(run(validMediaExample, doc, { ...REDOCLY, facets: ["media-type"] })).toEqual([
      expect.stringMatching(
        /^\/paths\/\/a\/post\/requestBody\/content\/application\/json\/schema Example validation errored: .+\.( <.*>)?$/,
      ),
    ])
  })
})
