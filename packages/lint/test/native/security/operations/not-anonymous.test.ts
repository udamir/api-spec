import { describe, expect, it } from "vite-plus/test"
import { requirementNotAnonymous } from "../../../../src/native/security/operations/not-anonymous.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OPENAPI_3, operation, SCHEMES_2, SCHEMES_3 } from "../documents.ts"

const anonymous = (path: string) => ({
  code: "security-requirement-not-anonymous",
  message: "Security requirement is empty, which allows anonymous access",
  path,
  severity: 0,
})

describe("security-requirement-not-anonymous", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(requirementNotAnonymous)
  })

  it.each(OPENAPI_3)("reports empty requirements of the document and of operations in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      security: [{}],
      components: { securitySchemes: SCHEMES_3 },
      paths: { "/pets": { get: operation({ security: [{ bearer: [] }, {}] }), put: operation({ security: [] }) } },
    })
    expect(await lintWith(requirementNotAnonymous, text)).toEqual([
      anonymous("paths./pets.get.security.1"),
      anonymous("security.0"),
    ])
  })

  it.each(OPENAPI_3)("accepts named requirements in OpenAPI %s", async (version) => {
    const text = oas3(version, { security: [{ bearer: [] }], components: { securitySchemes: SCHEMES_3 } })
    expect(await lintWith(requirementNotAnonymous, text)).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    expect(await lintWith(requirementNotAnonymous, oas2({ securityDefinitions: SCHEMES_2, security: [{}] }))).toEqual([
      anonymous("security.0"),
    ])
    expect(
      await lintWith(requirementNotAnonymous, oas2({ securityDefinitions: SCHEMES_2, security: [{ key: [] }] })),
    ).toEqual([])
  })
})
