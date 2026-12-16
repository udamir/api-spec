import { describe, expect, it } from "vite-plus/test"
import { rateLimitDeclared } from "../../../../src/native/security/responses/rate-limit.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OK, oas2, oas3, OPENAPI_3, operation } from "../documents.ts"

const missing = (path: string, name: string) => ({
  code: "response-rate-limit-declared",
  message: `Operation "${name}" declares neither a "429" response nor rate-limit headers`,
  path,
  severity: 0,
})

const header = { schema: { type: "integer" } }

describe("response-rate-limit-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(rateLimitDeclared)
  })

  it.each(OPENAPI_3)(
    "reports operations without a 429 response or rate-limit headers in OpenAPI %s",
    async (version) => {
      const text = oas3(version, {
        paths: {
          "/pets": {
            get: operation(),
            put: operation({ responses: { "200": { description: "ok", headers: { "X-Rate": header } } } }),
            post: operation({ responses: { "429": OK } }),
            patch: operation({
              responses: { "200": { description: "ok", headers: { "x-ratelimit-remaining": header } } },
            }),
            delete: operation({ responses: { "503": { description: "busy", headers: { "Retry-After": header } } } }),
            head: { description: "no responses" },
          },
        },
      })
      expect(await lintWith(rateLimitDeclared, text)).toEqual([
        missing("paths./pets.get.responses", "GET /pets"),
        missing("paths./pets.head", "HEAD /pets"),
        missing("paths./pets.put.responses", "PUT /pets"),
      ])
    },
  )

  it.each(OPENAPI_3)("reads headers of referenced responses in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      paths: {
        "/pets": {
          get: { responses: { "200": { $ref: "#/components/responses/Limited" } } },
          put: { responses: { "200": { $ref: "#/components/responses/Missing" } } },
        },
      },
      components: {
        responses: { Limited: { description: "ok", headers: { RateLimit: header, "RateLimit-Policy": header } } },
      },
    })
    const results = (await lintWith(rateLimitDeclared, text)).filter((result) => result.code === rateLimitDeclared.id)
    expect(results).toEqual([missing("paths./pets.put.responses", "PUT /pets")])
  })

  it("checks Swagger 2.0", async () => {
    const paths = {
      "/pets": {
        get: operation(),
        post: operation({
          responses: { "201": { description: "ok", headers: { "RateLimit-Limit": { type: "integer" } } } },
        }),
      },
    }
    expect(await lintWith(rateLimitDeclared, oas2({ paths }))).toEqual([
      missing("paths./pets.get.responses", "GET /pets"),
    ])
    expect(
      await lintWith(rateLimitDeclared, oas2({ paths: { "/pets": { get: operation({ responses: { "429": OK } }) } } })),
    ).toEqual([])
  })
})
