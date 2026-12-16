import { describe, expect, it } from "vite-plus/test"
import { documentStructure } from "../../../../src/native/openapi/structure/document-structure.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

const lines = async (text: string): Promise<string[]> =>
  (await lintWith(documentStructure, text)).map((result) => `${result.path}: ${result.message}`)

describe("document-structure", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(documentStructure)
  })

  it("checks OpenAPI 2.0 objects, maps and conditional fields", async () => {
    const doc = [
      "swagger: '2.0'",
      "info: { title: t, version: 1 }",
      "paths:",
      "  pets: {}",
      "  /a: 3",
      "  /b:",
      "    get:",
      "      parameters:",
      "        - { name: b, in: body }",
      "        - { name: q, in: query, type: date, items: { type: string, maximum: x } }",
      "        - { name: r, in: somewhere, type: string }",
      "        - { name: s, in: 3, type: string }",
      "      responses: { '200': 3, x-a: 1 }",
      "      security: [{ k: {} }, { x-a: 1 }]",
      "securityDefinitions:",
      "  k: { type: apiKey }",
      "  o: { type: oauth2, flow: accessCode, scopes: {} }",
      "  p: { type: oauth2, flow: other, scopes: {} }",
      "definitions:",
      "  A: { type: [string], xml: { attribute: yes }, nullable: true, minimum: 3 }",
      "",
    ].join("\n")
    expect(await lines(doc)).toEqual(
      [
        'definitions.A.nullable: "nullable" is not allowed in Schema',
        'definitions.A.type: "type" is an array, not a string',
        'definitions.A.xml.attribute: "attribute" is a string, not a boolean',
        'info.version: "version" is a number, not a string',
        'paths./a: Path "/a" is a number, not an object',
        'paths./b.get.parameters.0: Parameter has no "schema"',
        'paths./b.get.parameters.1.items.maximum: "maximum" is a string, not a number',
        'paths./b.get.parameters.1.type: "type" is "date", not "string", "number", "integer", "boolean", "array" or "file"',
        'paths./b.get.parameters.2.in: "in" is "somewhere", not "query", "header", "path", "formData" or "body"',
        'paths./b.get.parameters.3.in: "in" is a number, not a string',
        'paths./b.get.responses.200: Response "200" is a number, not an object',
        'paths./b.get.security.0.k: Security requirement "k" is an object, not an array',
        'paths.pets: Path "pets" does not start with "/"',
        'securityDefinitions.k: Security scheme has no "name"',
        'securityDefinitions.k: Security scheme has no "in"',
        'securityDefinitions.o: Security scheme has no "authorizationUrl"',
        'securityDefinitions.o: Security scheme has no "tokenUrl"',
        'securityDefinitions.p.flow: "flow" is "other", not "implicit", "password", "application" or "accessCode"',
      ].sort(),
    )
  })

  it("checks that lists of objects hold objects", async () => {
    const doc = [
      "openapi: 3.1.0",
      "info: { title: t, version: '1' }",
      "servers: [null, { url: / }]",
      "tags: [1]",
      "security: [[]]",
      "paths:",
      "  /a:",
      "    parameters: [s]",
      "    get: { responses: {}, servers: [true], security: [{}] }",
      "",
    ].join("\n")
    expect(await lines(doc)).toEqual([
      'paths./a.get.servers.0: "servers" item 0 is a boolean, not an object',
      'paths./a.parameters.0: "parameters" item 0 is a string, not an object',
      'security.0: "security" item 0 is an array, not an object',
      'servers.0: "servers" item 0 is null, not an object',
      'tags.0: "tags" item 0 is a number, not an object',
    ])
  })

  it("checks OpenAPI 3.0 objects", async () => {
    const doc = [
      "openapi: 3.0.3",
      "info: { title: t, version: '1', summary: s }",
      "servers: [{ url: u, variables: { v: { enum: [] } } }]",
      "paths:",
      "  /a:",
      "    get:",
      "      requestBody: {}",
      "      responses: { '200': { description: ok, content: { a/b: { schema: { type: string, nullable: 1 } } } } }",
      "components:",
      "  securitySchemes:",
      "    h: { type: http }",
      "    o: { type: oauth2, flows: { implicit: { scopes: {} }, clientCredentials: { scopes: {} } } }",
      "    m: { type: mutualTLS }",
      "",
    ].join("\n")
    expect(await lines(doc)).toEqual([
      'components.securitySchemes.h: Security scheme has no "scheme"',
      'components.securitySchemes.m.type: "type" is "mutualTLS", not "apiKey", "http", "oauth2" or "openIdConnect"',
      'components.securitySchemes.o.flows.clientCredentials: OAuth flow has no "tokenUrl"',
      'components.securitySchemes.o.flows.implicit: OAuth flow has no "authorizationUrl"',
      'info.summary: "summary" is not allowed in Info',
      'paths./a.get.requestBody: Request body has no "content"',
      'paths./a.get.responses.200.content.a/b.schema.nullable: "nullable" is a number, not a boolean',
      'servers.0.variables.v: Server variable has no "default"',
    ])
  })

  it("checks OpenAPI 3.1 and 3.2 additions", async () => {
    expect(await lines("openapi: 3.1.0\ninfo: { title: t, version: '1', summary: s }\n")).toEqual([
      ': Document has none of "paths", "components" or "webhooks"',
    ])
    const v32 = [
      "openapi: 3.2.0",
      "$self: 'https://petstore.io/openapi'",
      "info: { title: t, version: '1' }",
      "components:",
      "  schemas: { A: { anything: 1 } }",
      "  responses: { R: { summary: s } }",
      "  securitySchemes: { d: { type: oauth2, flows: { deviceAuthorization: { scopes: {} } } } }",
      "  examples: { E: { dataValue: 1, extra: 1 } }",
      "",
    ].join("\n")
    expect(await lines(v32)).toEqual([
      'components.examples.E.extra: "extra" is not allowed in Example',
      'components.securitySchemes.d.flows.deviceAuthorization: OAuth flow has no "deviceAuthorizationUrl"',
      'components.securitySchemes.d.flows.deviceAuthorization: OAuth flow has no "tokenUrl"',
    ])
  })

  it("accepts every value type of the tables", async () => {
    const doc = [
      "swagger: '2.0'",
      "info: { title: t, version: '1' }",
      "paths:",
      "  /a:",
      "    get:",
      "      deprecated: true",
      "      parameters: [{ name: q, in: query, type: integer, maxLength: 1.5, default: [1] }]",
      "      responses: { default: { description: d } }",
      "definitions: { A: { additionalProperties: false, items: [] } }",
      "",
    ].join("\n")
    expect(await lines(doc)).toEqual([
      'definitions.A.items: "items" is an array, not an object',
      'paths./a.get.parameters.0.maxLength: "maxLength" is a number, not an integer',
    ])
  })
})

describe("document-structure values of any type", () => {
  it("accepts any value where the specification allows any, and requirement lists", async () => {
    expect(
      await lines(
        "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\nsecurity: [{ k: [] }]\ncomponents:\n  examples:\n    E: { value: 3 }\n",
      ),
    ).toEqual([])
  })
})
