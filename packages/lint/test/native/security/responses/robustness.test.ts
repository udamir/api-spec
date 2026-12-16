import { describe, expect, it } from "vite-plus/test"
import { errorContent } from "../../../../src/native/security/responses/error-content.ts"
import { forbiddenDeclared } from "../../../../src/native/security/responses/forbidden.ts"
import { rateLimitDeclared } from "../../../../src/native/security/responses/rate-limit.ts"
import { unauthorizedDeclared } from "../../../../src/native/security/responses/unauthorized.ts"
import { lintWith } from "../../support/lint-with.ts"
import { oas3, SCHEMES_3 } from "../documents.ts"

describe("security responses on a large document", () => {
  it("report nothing on many operations that declare their errors", async () => {
    const error = { $ref: "#/components/responses/Error" }
    const responses = { "200": { description: "ok" }, "401": error, "403": error, "429": error, "500": error }
    const paths: Record<string, unknown> = {}
    for (let index = 0; index < 2000; index += 1) paths[`/items${index}`] = { get: { responses }, post: { responses } }
    const text = oas3("3.1.0", {
      security: [{ bearer: [] }],
      paths,
      components: {
        securitySchemes: SCHEMES_3,
        responses: {
          Error: { description: "error", content: { "application/problem+json": { schema: { type: "object" } } } },
        },
      },
    })
    for (const spec of [unauthorizedDeclared, forbiddenDeclared, rateLimitDeclared, errorContent])
      expect(await lintWith(spec, text)).toEqual([])
  })
})
