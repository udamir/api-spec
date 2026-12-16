import { describe, expect, it } from "vite-plus/test"
import { adminScope } from "../../../../src/native/security/operations/admin-scope.ts"
import { operationCovered } from "../../../../src/native/security/operations/covered.ts"
import { requirementNotAnonymous } from "../../../../src/native/security/operations/not-anonymous.ts"
import { lintWith } from "../../support/lint-with.ts"
import { oas3, operation, SCHEMES_3 } from "../documents.ts"

describe("security operations on a large document", () => {
  it("report nothing on many secured operations", async () => {
    const paths: Record<string, unknown> = { "/admin/jobs": { post: operation({ security: [{ oauth: ["admin"] }] }) } }
    for (let index = 0; index < 2000; index += 1) paths[`/items${index}/{id}`] = { get: operation(), put: operation() }
    const text = oas3("3.1.0", { security: [{ oauth: ["read"] }], components: { securitySchemes: SCHEMES_3 }, paths })
    for (const spec of [operationCovered, requirementNotAnonymous, adminScope])
      expect(await lintWith(spec, text)).toEqual([])
  })
})
