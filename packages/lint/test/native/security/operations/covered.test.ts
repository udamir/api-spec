import { describe, expect, it } from "vite-plus/test"
import { operationCovered } from "../../../../src/native/security/operations/covered.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OPENAPI_3, operation, SCHEMES_2, SCHEMES_3 } from "../documents.ts"

const uncovered = (path: string, name: string) => ({
  code: "security-operation-covered",
  message: `Operation "${name}" has no security requirement`,
  path,
  severity: 0,
})

describe("security-operation-covered", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(operationCovered)
  })

  it.each(OPENAPI_3)("reports operations without security in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      components: { securitySchemes: SCHEMES_3 },
      paths: {
        "/pets": { get: operation(), post: operation({ security: [{ bearer: [] }] }) },
        "/open": { get: operation({ security: [] }), put: operation({ security: [{}] }) },
      },
    })
    expect(await lintWith(operationCovered, text)).toEqual([
      uncovered("paths./open.get", "GET /open"),
      uncovered("paths./open.put", "PUT /open"),
      uncovered("paths./pets.get", "GET /pets"),
    ])
  })

  it.each(OPENAPI_3)("accepts the document's security in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      security: [{ bearer: [] }],
      components: { securitySchemes: SCHEMES_3 },
      paths: { "/pets": { get: operation(), delete: operation({ security: [{}, { oauth: ["admin"] }] }) } },
    })
    expect(await lintWith(operationCovered, text)).toEqual([])
  })

  it("checks Swagger 2.0 operations", async () => {
    const paths = { "/pets": { get: operation(), post: operation({ security: [{ key: [] }] }) } }
    expect(await lintWith(operationCovered, oas2({ securityDefinitions: SCHEMES_2, paths }))).toEqual([
      uncovered("paths./pets.get", "GET /pets"),
    ])
    const secured = oas2({ securityDefinitions: SCHEMES_2, security: [{ key: [] }], paths })
    expect(await lintWith(operationCovered, secured)).toEqual([])
  })

  it("checks only state-changing methods with methods: writes", async () => {
    const text = oas3("3.2.0", {
      paths: {
        "/pets": {
          get: operation(),
          head: operation(),
          query: operation(),
          patch: operation(),
          additionalOperations: { LOCK: operation() },
        },
      },
    })
    expect(await lintWith(operationCovered, text, { options: { methods: "writes" } })).toEqual([
      uncovered("paths./pets.additionalOperations.LOCK", "LOCK /pets"),
      uncovered("paths./pets.patch", "PATCH /pets"),
    ])
  })

  it("leaves out callbacks and webhooks, and checks referenced path items at their definition", async () => {
    const text = oas3("3.1.0", {
      paths: {
        "/pets": {
          post: operation({
            security: [{ bearer: [] }],
            callbacks: { done: { "{$request.body#/url}": { post: operation() } } },
          }),
        },
        "/shared": { $ref: "#/components/pathItems/Shared" },
      },
      webhooks: { created: { post: operation() } },
      components: { securitySchemes: SCHEMES_3, pathItems: { Shared: { get: operation() } } },
    })
    expect(await lintWith(operationCovered, text)).toEqual([
      uncovered("components.pathItems.Shared.get", "GET /shared"),
    ])
  })
})
