import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../../test/native-api-support.ts"
import { RESPONSE_4XX_RULES } from "./responses-4xx.ts"
import { AMBIGUOUS_PATH_RULES } from "./ambiguous-paths.ts"

const rule = RESPONSE_4XX_RULES["operation-4xx-response"]

describe("operation-4xx-response", () => {
  const document = openapi("3.1.0", {
    paths: {
      "/a": {
        get: { responses: { "200": { description: "x" } } },
        put: { responses: { "4XX": { description: "x" } } },
        post: { responses: { "404": { description: "x" } } },
        delete: { responses: null },
        patch: {
          responses: { "200": { description: "x" } },
          callbacks: { cb: { "{$url}": { post: { responses: { default: { description: "x" } } } } } },
        },
        head: {},
      },
    },
    webhooks: { hook: { post: { responses: { "200": { description: "x" } } } } },
  })

  it("every operation below paths and its callbacks has a 4XX response (both profiles)", () => {
    const expected = [
      "/paths//a/get/responses@key Operation must have at least one `4XX` response.",
      "/paths//a/delete/responses@key Operation must have at least one `4XX` response.",
      "/paths//a/patch/responses@key Operation must have at least one `4XX` response.",
      "/paths//a/patch/callbacks/cb/{$url}/post/responses@key Operation must have at least one `4XX` response.",
    ]
    const { native, redocly } = runBoth(rule, document)
    expect(native.toSorted()).toEqual(expected.toSorted())
    expect(redocly.toSorted()).toEqual(expected.toSorted())
  })

  it("webhooks with validateWebhooks; excludedMethods skip operations by method", () => {
    const options = { validateWebhooks: true, excludedMethods: ["GET", "patch"] }
    expect(runNative(rule, document, { options }).toSorted()).toEqual([
      "/paths//a/delete/responses@key Operation must have at least one `4XX` response.",
      "/paths//a/patch/callbacks/cb/{$url}/post/responses@key Operation must have at least one `4XX` response.",
      "/webhooks/hook/post/responses@key Operation must have at least one `4XX` response.",
    ])
  })
})

describe("no-ambiguous-paths", () => {
  it("reports the later of two paths every request could match both of", () => {
    const paths = Object.fromEntries(
      ["/a/{id}", "/a/b", "/{x}/b", "/a/{id}/c", "/a/{other}", "/b/{id}"].map((key) => [key, {}]),
    )
    expect(runBoth(AMBIGUOUS_PATH_RULES["no-ambiguous-paths"], openapi("3.0.3", { paths })).native).toEqual([
      "/paths//{x}/b@key Paths should resolve unambiguously. Found two ambiguous paths: `/a/{id}` and `/{x}/b`.",
      "/paths//a/{other}@key Paths should resolve unambiguously. Found two ambiguous paths: `/a/{id}` and `/a/{other}`.",
      "/paths//b/{id}@key Paths should resolve unambiguously. Found two ambiguous paths: `/{x}/b` and `/b/{id}`.",
    ])
  })
})
