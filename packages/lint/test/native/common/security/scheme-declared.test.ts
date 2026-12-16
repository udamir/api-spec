import { describe, expect, it } from "vite-plus/test"
import { securitySchemeDeclared } from "../../../../src/native/common/security/scheme-declared.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("security-scheme-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(securitySchemeDeclared)
  })

  it("reads OpenAPI 2.0 security definitions", async () => {
    const doc =
      "swagger: '2.0'\ninfo: { title: t, version: '1' }\npaths:\n  /a:\n    get:\n      security: [{ basic: [] }, { other: [] }]\n      responses: { '200': { description: ok } }\nsecurityDefinitions:\n  basic: { type: basic }\n"
    expect(await lintWith(securitySchemeDeclared, doc)).toEqual([
      {
        code: "security-scheme-declared",
        message: 'Security scheme "other" is not defined',
        path: "paths./a.get.security.1.other",
        severity: 0,
      },
    ])
  })

  it("accepts OpenAPI 3.2 URI references to schemes", async () => {
    const doc = [
      "openapi: 3.2.0",
      "info: { title: t, version: '1' }",
      "paths: {}",
      "components: { securitySchemes: { k: { type: http, scheme: basic } } }",
      "security: [{ '#/components/securitySchemes/k': [] }, { 'other.yaml#/k': [] }, { '#/components/securitySchemes/x': [] }, 3]",
      "",
    ].join("\n")
    expect(await lintWith(securitySchemeDeclared, doc)).toEqual([
      {
        code: "security-scheme-declared",
        message: 'Security scheme "#/components/securitySchemes/x" is not defined',
        path: "security.2.#/components/securitySchemes/x",
        severity: 0,
      },
    ])
  })

  it("checks AsyncAPI 2 requirements, and documents without components", async () => {
    const doc =
      "asyncapi: 2.6.0\ninfo: { title: t, version: '1' }\nchannels: {}\nservers:\n  s: { url: 'a', protocol: mqtt, security: [{ user: [] }] }\n"
    expect(await lintWith(securitySchemeDeclared, doc, { family: "asyncapi" })).toEqual([
      {
        code: "security-scheme-declared",
        message: 'Security scheme "user" is not defined',
        path: "servers.s.security.0.user",
        severity: 0,
      },
    ])
  })
})
