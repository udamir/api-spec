import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../native-api-support.ts"
import { API_RULES } from "../../../../src/rules/native/api/registry.ts"

const apiRule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const rule = apiRule("operation-4xx-response")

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
    const at = [
      "/paths//a/get/responses@key",
      "/paths//a/delete/responses@key",
      "/paths//a/patch/responses@key",
      "/paths//a/patch/callbacks/cb/{$url}/post/responses@key",
    ]
    const { native, redocly } = runBoth(rule, document)
    expect(native.toSorted()).toEqual(at.map((place) => `${place} Operation has no 4XX response`).toSorted())
    expect(redocly.toSorted()).toEqual(
      at.map((place) => `${place} Operation must have at least one \`4XX\` response.`).toSorted(),
    )
  })

  it("webhooks with validateWebhooks; excludedMethods skip operations by method", () => {
    const options = { validateWebhooks: true, excludedMethods: ["GET", "patch"] }
    expect(runNative(rule, document, { options }).toSorted()).toEqual([
      "/paths//a/delete/responses@key Operation has no 4XX response",
      "/paths//a/patch/callbacks/cb/{$url}/post/responses@key Operation has no 4XX response",
      "/webhooks/hook/post/responses@key Operation has no 4XX response",
    ])
  })
})

describe("no-ambiguous-paths", () => {
  it("reports the later of two paths every request could match both of", () => {
    const paths = Object.fromEntries(
      ["/a/{id}", "/a/b", "/{x}/b", "/a/{id}/c", "/a/{other}", "/b/{id}"].map((key) => [key, {}]),
    )
    const both = runBoth(apiRule("no-ambiguous-paths"), openapi("3.0.3", { paths }))
    expect(both.native).toEqual([
      '/paths//{x}/b@key Path "/{x}/b" is ambiguous with path "/a/{id}"',
      '/paths//a/{other}@key Path "/a/{other}" is ambiguous with path "/a/{id}"',
      '/paths//b/{id}@key Path "/b/{id}" is ambiguous with path "/{x}/b"',
    ])
    expect(both.redocly).toEqual([
      "/paths//{x}/b@key Paths should resolve unambiguously. Found two ambiguous paths: `/a/{id}` and `/{x}/b`.",
      "/paths//a/{other}@key Paths should resolve unambiguously. Found two ambiguous paths: `/a/{id}` and `/a/{other}`.",
      "/paths//b/{id}@key Paths should resolve unambiguously. Found two ambiguous paths: `/{x}/b` and `/b/{id}`.",
    ])
  })
})
