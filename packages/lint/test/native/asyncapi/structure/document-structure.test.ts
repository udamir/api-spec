import { describe, expect, it } from "vite-plus/test"
import { documentStructure } from "../../../../src/native/asyncapi/structure/document-structure.ts"
import { schemaOf } from "../../../../src/native/asyncapi/structure/schemas.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { doc2, doc3, large2, large3 } from "../support.ts"

const lint = async (text: string) =>
  (await lintWith(documentStructure, text)).filter((result) => result.code === "document-structure")

const messages = async (text: string) => (await lint(text)).map((result) => `${result.path} | ${result.message}`)

describe("document-structure (AsyncAPI)", () => {
  it("reports nothing before its schemas are loaded or for a document of an unknown version", async () => {
    await lintWith(documentStructure, "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\n")
    expect(schemaOf("3.0.0")).toBeUndefined()
    const reports: unknown[] = []
    const visit = documentStructure.rule.paths?.asyncapi?.visit
    const ctx = { report: (report: unknown) => reports.push(report) } as unknown as Parameters<
      NonNullable<typeof visit>
    >[1]
    visit?.({ value: { asyncapi: "3.0.0", info: {} } } as never, ctx)
    visit?.({ value: { asyncapi: 4, info: {} } } as never, ctx)
    expect(reports).toEqual([])
  })

  it("behaves as its examples say", async () => {
    await expectExamples(documentStructure)
  })

  it("reports one result per offending member of a 2.x document", async () => {
    const text = doc2(
      "channels:\n  a:\n    publish:\n      message: { payload: {}, foo: 1, correlationId: { location: 1 } }\ncomponents:\n  securitySchemes:\n    k: { type: apiKey, in: header }\n",
    )
    expect(await lint(text)).toEqual([
      {
        code: "document-structure",
        message: 'Member "location" of Correlation id is a number, not a string',
        path: "channels.a.publish.message.correlationId.location",
        severity: 0,
      },
      {
        code: "document-structure",
        message: 'Message does not allow member "foo"',
        path: "channels.a.publish.message.foo",
        severity: 0,
      },
      {
        code: "document-structure",
        message: 'Member "in" of Security scheme is "header", not "user" or "password"',
        path: "components.securitySchemes.k.in",
        severity: 0,
      },
    ])
  })

  it("reports 3.x members, values and security schemes by the type they select", async () => {
    const text = doc3(
      "channels: { a: { address: x, messages: { m: { payload: { type: string }, bad: 1 } } } }\noperations: { o: { action: sned, channel: { $ref: '#/channels/a' } } }\nservers:\n  s: { host: h, protocol: kafka, security: [ { type: oauth2 }, { type: oauth3 }, { type: http, scheme: basic, bearerFormat: x } ] }\ncomponents: { schemas: { A: { type: object, properties: 5 } } }\n",
    )
    expect(await messages(text)).toEqual([
      'channels.a.messages.m.bad | Message does not allow member "bad"',
      'components.schemas.A.properties | Member "properties" of Schema is a number, not an object',
      'operations.o.action | Member "action" of Operation is "sned", not "send" or "receive"',
      'servers.s.security.0 | Security scheme requires member "flows"',
      'servers.s.security.1.type | Member "type" of Security scheme is "oauth3", not "userPassword", "apiKey", "X509", "symmetricEncryption", "asymmetricEncryption", "http", "httpApiKey", "oauth2", "openIdConnect", "plain", "scramSha256", "scramSha512" or "gssapi"',
      'servers.s.security.2.bearerFormat | Security scheme does not allow member "bearerFormat"',
    ])
  })

  it("words other constraints with the validator's detail, and an unknown minor version by its enum", async () => {
    const text =
      "asyncapi: 3.7.0\nid: 'not a uri'\ninfo: { title: t, version: '1', contact: { email: x }, tags: [ { name: a }, { nam: b } ] }\n"
    expect(await messages(text)).toEqual([
      'asyncapi | Member "asyncapi" of Document is "3.7.0", not "3.1.0"',
      'id | Member "id" of Document must match format "uri"',
      'info.contact.email | Member "email" of Contact must match format "email"',
      'info.tags.1 | Tag requires member "name"',
      'info.tags.1.nam | Tag does not allow member "nam"',
    ])
    expect(await messages(doc2("channels: {}\ndefaultContentType: [1]\ntags: [ { name: a }, { name: a } ]\n"))).toEqual(
      [
        'defaultContentType | Member "defaultContentType" of Document is an array, not a string',
        'tags | Member "tags" of Document must NOT have duplicate items (items ## 0 and 1 are identical)',
      ],
    )
  })

  it("names every type a value may have", async () => {
    expect(await messages(doc3("channels: { a: { address: 5 } }\n"))).toEqual([
      'channels.a.address | Member "address" of Channel is a number, not a string or null',
    ])
  })

  it("reports a constant mismatch with its allowed value", async () => {
    expect(await messages("asyncapi: 3.0.5\ninfo: { title: t, version: '1' }\n")).toEqual([
      'asyncapi | Member "asyncapi" of Document is "3.0.5", not "3.0.0"',
    ])
  })

  it("accepts valid and large documents", async () => {
    expect(await lint(large3())).toEqual([])
    expect(await lint(large2())).toEqual([])
  })
})
