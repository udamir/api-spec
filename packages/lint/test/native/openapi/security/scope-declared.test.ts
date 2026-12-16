import { describe, expect, it } from "vite-plus/test"
import { securityScopeDeclared } from "../../../../src/native/openapi/security/scope-declared.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("security-scope-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(securityScopeDeclared)
  })

  it("reads OpenAPI 2.0 scopes and skips other schemes and malformed lists", async () => {
    const doc = [
      "swagger: '2.0'",
      "info: { title: t, version: '1' }",
      "paths: {}",
      "securityDefinitions:",
      "  auth: { type: oauth2, flow: implicit, authorizationUrl: 'https://a.io', scopes: { read: r } }",
      "  key: { type: apiKey, name: k, in: header }",
      "  bad: { type: oauth2, flow: implicit, scopes: 3 }",
      "security: [{ auth: [read, write, 3], key: [x], missing: [y], bad: [z] }, { auth: 3 }]",
      "",
    ].join("\n")
    expect((await lintWith(securityScopeDeclared, doc)).map((r) => `${r.path}: ${r.message}`)).toEqual([
      'security.0.auth.1: Scope "write" is not defined in security scheme "auth"',
      'security.0.bad.0: Scope "z" is not defined in security scheme "bad"',
    ])
  })

  it("reads OpenAPI 3.x flows through references", async () => {
    const doc = [
      "openapi: 3.0.3",
      "info: { title: t, version: '1' }",
      "paths: {}",
      "components:",
      "  securitySchemes:",
      "    auth: { $ref: '#/components/securitySchemes/real' }",
      "    real: { type: oauth2, flows: { implicit: { authorizationUrl: 'https://a.io', scopes: { a: a } }, password: 3 } }",
      "security: [{ auth: [a, b] }, 3]",
      "",
    ].join("\n")
    expect((await lintWith(securityScopeDeclared, doc)).map((r) => r.message)).toEqual([
      'Scope "b" is not defined in security scheme "auth"',
    ])
  })
})
