import { describe, expect, it } from "vite-plus/test"
import { oas2, oas3 } from "../../../test/native-meta-support.ts"
import {
  defineCorsOrigin,
  defineErrorResponses401,
  defineErrorResponses500,
  defineErrorValidation,
  rateLimit,
  rateLimitResponses429,
  rateLimitRetryAfter,
  run,
} from "../../../test/security-tree.ts"

const doc = oas3(
  {
    paths: {
      "/a": {
        get: {
          responses: {
            "200": { description: "ok", headers: { "x-ratelimit-limit": {}, "Access-Control-Allow-Origin": {} } },
            "4XX": { $ref: "#/components/responses/Error" },
            "429": { description: "slow", headers: { "retry-after": {}, RateLimit: {} }, content: { "a/b": {} } },
            "500": { description: "x" },
            "x-extension": {},
          },
        },
        post: { security: [{}], responses: { $ref: "#/components/x-responses" } },
        put: { responses: "nonsense" },
      },
    },
    webhooks: { hook: { post: { responses: { "200": { description: "x" } } } } },
    components: {
      responses: { Error: { description: "e", headers: { $ref: "#/components/x-headers" } } },
      "x-headers": { "RateLimit-Limit": {}, "RateLimit-Reset": {} },
      "x-responses": { "201": { description: "made" }, "401": { description: "no", content: {} } },
    },
  },
  "3.1.0",
)

describe("rate limiting", () => {
  it("rate-limit: any complete header set, refs followed", () => {
    expect(run(rateLimit, doc)).toEqual([
      '/components/x-responses/201 Response "201" has no rate-limit headers',
      '/components/x-responses/401 Response "401" has no rate-limit headers',
    ])
    expect(run(rateLimit, doc, { options: { headerSets: [["RateLimit"]] } })).toHaveLength(4)
    expect(() => run(rateLimit, doc, { options: { headerSets: ["x"] } })).toThrow("an array of arrays of strings")
  })

  it("rate-limit-retry-after", () => {
    expect(run(rateLimitRetryAfter, doc)).toEqual([])
    const responses = { "429": { description: "x", headers: { RateLimit: {} } }, "430": { description: "y" } }
    const missing = oas3({ paths: { "/a": { get: { responses } } } })
    expect(run(rateLimitRetryAfter, missing)).toEqual([
      '/paths/~1a/get/responses/429 Response "429" has no "Retry-After" header',
    ])
    const bare = oas3({ paths: { "/a": { get: { responses: { "429": { description: "x" } } } } } })
    expect(run(rateLimitRetryAfter, bare)).toEqual([])
  })

  it("rate-limit-responses-429", () => {
    expect(run(rateLimitResponses429, doc)).toEqual([
      '/paths/~1a/get/responses/429 Response "429" has no "content" with a schema',
      '/paths/~1a/post/responses Operation "post /a" has no "429" response',
    ])
  })
})

describe("error responses", () => {
  it("401 and 500: present with content; no 401 for anonymous-only operations", () => {
    expect(run(defineErrorResponses401, doc)).toEqual([
      '/paths/~1a/get/responses Operation "get /a" has no "401" response',
    ])
    expect(run(defineErrorResponses500, doc)).toEqual([
      '/paths/~1a/get/responses/500 Response "500" has no "content" with a schema',
      '/paths/~1a/post/responses Operation "post /a" has no "500" response',
    ])
  })

  it("define-error-validation", () => {
    expect(run(defineErrorValidation, doc)).toEqual([
      '/paths/~1a/post/responses Operation "post /a" has no "400", "422" or "4XX" response',
    ])
    expect(run(defineErrorValidation, doc, { options: { codes: ["4XX", "201"] } })).toEqual([])
  })

  it("OpenAPI 2.0 responses need no content", () => {
    const swagger = oas2({ paths: { "/a": { get: { responses: { "500": { description: "x" } } } } } })
    expect(run(defineErrorResponses500, swagger)).toEqual([])
  })
})

describe("define-cors-origin", () => {
  it("every response, the header name an option", () => {
    expect(run(defineCorsOrigin, doc)).toEqual([
      '/components/responses/Error/headers Response "4XX" has no "Access-Control-Allow-Origin" header',
      '/components/x-responses/201/headers Response "201" has no "Access-Control-Allow-Origin" header',
      '/components/x-responses/401/headers Response "401" has no "Access-Control-Allow-Origin" header',
      '/paths/~1a/get/responses/429/headers Response "429" has no "Access-Control-Allow-Origin" header',
      '/paths/~1a/get/responses/500/headers Response "500" has no "Access-Control-Allow-Origin" header',
    ])
    expect(run(defineCorsOrigin, doc, { options: { header: "RateLimit" } })).toHaveLength(5)
  })
})
