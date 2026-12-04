import { describe, expect, it } from "vite-plus/test"
import { oas2, oas3, redocly, run } from "../../../test/native-meta-support.ts"
import { operationSingularTag, operationTagDefined, operationTags } from "./operation-tags.ts"

const document = (version = "3.0.3") =>
  oas3(
    {
      tags: [{ name: "a" }, { $ref: "#/x" }],
      paths: {
        "/p": {
          get: { tags: ["a", "b"] },
          put: { tags: [] },
          post: {},
          delete: null,
          patch: { tags: [7] },
          options: {
            callbacks: { cb: { "{$url}": { post: { tags: ["c"] } } } },
            tags: ["a"],
          },
        },
      },
      "x-webhooks": { hook: { post: { tags: ["w"] } }, ref: { $ref: "#/paths/~1p" }, bad: "x" },
    },
    version,
  )

describe("operation-tags", () => {
  it("natively: a non-empty array on every operation (callbacks too), no `x-webhooks`", () => {
    expect(run(operationTags, document())).toEqual([
      "/paths/~1p/post/tags^ Operation must have a non-empty `tags` array.",
      "/paths/~1p/put/tags^ Operation must have a non-empty `tags` array.",
    ])
    expect(run(operationTags, oas3({ webhooks: { w: { post: {} } } }, "3.1.0"))).toEqual([
      "/webhooks/w/post/tags^ Operation must have a non-empty `tags` array.",
    ])
  })

  it("Redocly: falsy tags (an empty array passes), `null` operations and 3.0 `x-webhooks` (its vendor facet)", () => {
    expect(redocly(operationTags, document())).toEqual([
      "/paths/~1p/delete^ Operation tags should be defined",
      "/paths/~1p/post^ Operation tags should be defined",
    ])
    expect(redocly(operationTags, oas3({ "x-webhooks": { hook: { post: {}, get: null } } }))).toEqual([
      "/x-webhooks/hook/post^ Operation tags should be defined",
    ])
    expect(redocly(operationTags, oas3({ "x-webhooks": { hook: { post: {} } } }), { facets: [null] })).toEqual([])
    expect(redocly(operationTags, oas3({ "x-webhooks": { hook: { post: {} } } }, "3.1.0"))).toEqual([])
    expect(redocly(operationTags, oas3({ "x-webhooks": [] }))).toEqual([])
  })
})

describe("operation-tag-defined", () => {
  it("natively: each tag declared in the root list", () => {
    expect(run(operationTagDefined, document())).toEqual([
      '/paths/~1p/get/tags/1 Operation tag "b" is not defined in the global tags.',
      '/paths/~1p/options/callbacks/cb/{$url}/post/tags/0 Operation tag "c" is not defined in the global tags.',
      '/paths/~1p/patch/tags/0 Operation tag "7" is not defined in the global tags.',
    ])
    expect(run(operationTagDefined, oas2({ paths: { "/p": { get: { tags: ["a"] } } } }))).toEqual([
      '/paths/~1p/get/tags/0 Operation tag "a" is not defined in the global tags.',
    ])
  })

  it("Redocly's message; `x-webhooks` operations under its facet", () => {
    expect(redocly(operationTagDefined, document())).toEqual([
      "/paths/~1p/get/tags/1 Operation tags should be defined in global tags.",
      "/paths/~1p/options/callbacks/cb/{$url}/post/tags/0 Operation tags should be defined in global tags.",
      "/paths/~1p/patch/tags/0 Operation tags should be defined in global tags.",
      "/x-webhooks/hook/post/tags/0 Operation tags should be defined in global tags.",
    ])
  })
})

describe("operation-singular-tag", () => {
  it("reports more than one tag at `tags`", () => {
    expect(run(operationSingularTag, document())).toEqual([
      "/paths/~1p/get/tags^ Operation must have at most one tag, it has 2.",
    ])
    expect(redocly(operationSingularTag, document())).toEqual([
      "/paths/~1p/get/tags^ Operation `tags` object should have only one tag.",
    ])
  })
})
