import { describe, expect, it } from "vite-plus/test"
import { unauthorizedDeclared } from "../../../../src/native/security/responses/unauthorized.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OK, oas2, oas3, OPENAPI_3, operation, SCHEMES_2, SCHEMES_3 } from "../documents.ts"

const missing = (path: string, name: string) => ({
  code: "response-unauthorized-declared",
  message: `Secured operation "${name}" has no "401" response`,
  path,
  severity: 0,
})

describe("response-unauthorized-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(unauthorizedDeclared)
  })

  it.each(OPENAPI_3)("reports secured operations without a 401 response in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      security: [{ bearer: [] }],
      components: { securitySchemes: SCHEMES_3 },
      paths: {
        "/pets": {
          get: operation(),
          post: operation({ responses: { "201": OK, "401": OK } }),
          put: operation({ security: [] }),
          delete: { security: [{ oauth: ["admin"] }] },
        },
      },
    })
    expect(await lintWith(unauthorizedDeclared, text)).toEqual([
      missing("paths./pets.delete", "DELETE /pets"),
      missing("paths./pets.get.responses", "GET /pets"),
    ])
  })

  it.each(OPENAPI_3)("accepts operations without security in OpenAPI %s", async (version) => {
    const text = oas3(version, { paths: { "/pets": { get: operation() } } })
    expect(await lintWith(unauthorizedDeclared, text)).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    const paths = { "/pets": { get: operation(), post: operation({ responses: { "401": OK } }) } }
    const text = oas2({ securityDefinitions: SCHEMES_2, security: [{ key: [] }], paths })
    expect(await lintWith(unauthorizedDeclared, text)).toEqual([missing("paths./pets.get.responses", "GET /pets")])
    expect(await lintWith(unauthorizedDeclared, oas2({ paths }))).toEqual([])
  })
})
