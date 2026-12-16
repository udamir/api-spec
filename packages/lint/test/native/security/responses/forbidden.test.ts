import { describe, expect, it } from "vite-plus/test"
import { forbiddenDeclared } from "../../../../src/native/security/responses/forbidden.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OK, oas2, oas3, OPENAPI_3, operation, SCHEMES_2, SCHEMES_3 } from "../documents.ts"

const missing = (path: string, name: string) => ({
  code: "response-forbidden-declared",
  message: `Secured operation "${name}" has no "403" response`,
  path,
  severity: 0,
})

describe("response-forbidden-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(forbiddenDeclared)
  })

  it.each(OPENAPI_3)("reports secured operations without a 403 response in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      components: { securitySchemes: SCHEMES_3 },
      paths: {
        "/pets": {
          get: operation({ security: [{ bearer: [] }] }),
          put: operation({ security: [{ oauth: ["admin"] }] }),
          post: operation({ security: [{ oauth: ["admin"] }], responses: { "403": OK } }),
          delete: operation(),
        },
      },
    })
    expect(await lintWith(forbiddenDeclared, text)).toEqual([
      missing("paths./pets.get.responses", "GET /pets"),
      missing("paths./pets.put.responses", "PUT /pets"),
    ])
    expect(await lintWith(forbiddenDeclared, text, { options: { scopedOnly: true } })).toEqual([
      missing("paths./pets.put.responses", "PUT /pets"),
    ])
  })

  it.each(OPENAPI_3)("accepts operations that declare 403 in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      security: [{ bearer: [] }],
      components: { securitySchemes: SCHEMES_3 },
      paths: { "/pets": { get: operation({ responses: { "403": OK } }) } },
    })
    expect(await lintWith(forbiddenDeclared, text)).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    const paths = {
      "/pets": {
        get: operation({ security: [{ key: [] }] }),
        post: operation({ security: [{ key: [] }], responses: { "403": OK } }),
      },
    }
    const text = oas2({ securityDefinitions: SCHEMES_2, paths })
    expect(await lintWith(forbiddenDeclared, text)).toEqual([missing("paths./pets.get.responses", "GET /pets")])
    expect(await lintWith(forbiddenDeclared, oas2({ paths: { "/pets": { get: operation() } } }))).toEqual([])
  })
})
