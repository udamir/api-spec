import { describe, expect, it } from "vite-plus/test"
import { adminScope } from "../../../../src/native/security/operations/admin-scope.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OPENAPI_3, operation, SCHEMES_2, SCHEMES_3 } from "../documents.ts"

const shared = (path: string, name: string) => ({
  code: "security-scope-defined-for-admin",
  message: `Administrative operation "${name}" has the same security requirements as ordinary operations`,
  path,
  severity: 0,
})

describe("security-scope-defined-for-admin", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(adminScope)
  })

  it.each(OPENAPI_3)("compares requirement sets regardless of order in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      components: { securitySchemes: SCHEMES_3 },
      paths: {
        "/pets": { get: operation({ security: [{ oauth: ["read", "admin"], bearer: [] }, { bearer: [] }] }) },
        "/admin": { get: operation({ security: [{ bearer: [] }, { bearer: [], oauth: ["admin", "read"] }] }) },
        "/v1/Admin/users": { post: operation({ security: [{ oauth: ["admin"] }] }) },
      },
    })
    expect(await lintWith(adminScope, text)).toEqual([shared("paths./admin.get", "GET /admin")])
  })

  it.each(OPENAPI_3)("accepts administrative operations with their own scopes in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      security: [{ oauth: ["read"] }],
      components: { securitySchemes: SCHEMES_3 },
      paths: {
        "/pets": { get: operation() },
        "/admin/users": { delete: operation({ security: [{ oauth: ["admin"] }] }) },
      },
    })
    expect(await lintWith(adminScope, text)).toEqual([])
  })

  it("compares operations without security and with malformed requirements", async () => {
    const text = oas3("3.1.0", {
      paths: {
        "/pets": { get: operation(), put: operation({ security: ["key", { bearer: "x" }] }) },
        "/admin": { get: operation(), put: operation({ security: [{ bearer: "x" }, "key"] }) },
        "/administration": { get: operation() },
      },
    })
    expect(await lintWith(adminScope, text)).toEqual([
      shared("paths./admin.get", "GET /admin"),
      shared("paths./admin.put", "PUT /admin"),
    ])
  })

  it("checks Swagger 2.0", async () => {
    const paths = { "/pets": { get: operation() }, "/admin": { get: operation() } }
    expect(
      await lintWith(adminScope, oas2({ securityDefinitions: SCHEMES_2, security: [{ key: [] }], paths })),
    ).toEqual([shared("paths./admin.get", "GET /admin")])
    const own = { ...paths, "/admin": { get: operation({ security: [{ key: ["admin"] }] }) } }
    expect(await lintWith(adminScope, oas2({ securityDefinitions: SCHEMES_2, paths: own }))).toEqual([])
  })

  it("finds administrative paths by the pattern option", async () => {
    const text = oas3("3.1.0", { paths: { "/pets": { get: operation() }, "/internal/jobs": { get: operation() } } })
    expect(await lintWith(adminScope, text)).toEqual([])
    expect(await lintWith(adminScope, text, { options: { pattern: "^/internal/" } })).toEqual([
      shared("paths./internal/jobs.get", "GET /internal/jobs"),
    ])
  })

  it("leaves out callback operations", async () => {
    const callbacks = { done: { "/admin": { post: operation() } } }
    const text = oas3("3.1.0", { paths: { "/pets": { get: operation({ callbacks }) } } })
    expect(await lintWith(adminScope, text)).toEqual([])
  })

  it("reports nothing when every operation is administrative", async () => {
    const text = oas3("3.1.0", { paths: { "/admin": { get: operation() } } })
    expect(await lintWith(adminScope, text)).toEqual([])
  })
})
