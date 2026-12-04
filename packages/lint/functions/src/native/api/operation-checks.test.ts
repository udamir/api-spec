import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../../test/native-api-support.ts"
import { API_RULES } from "./registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

describe("operation-parameters", () => {
  const doc = openapi("2.0", {
    paths: {
      "/a": {
        parameters: [
          { name: "p", in: "path" },
          { name: "p", in: "path" },
        ],
        post: {
          parameters: [
            { name: "q", in: "query" },
            { name: "q", in: "query" },
            { name: "b1", in: "body" },
            { name: "b2", in: "body" },
            { name: "f", in: "formData" },
            { $ref: "#/parameters/Q" },
            { $ref: "#/parameters/Missing" },
            null,
          ],
        },
        get: { parameters: [{ name: "only", in: "query" }] },
        put: {},
      },
    },
    parameters: { Q: { name: "q", in: "query" } },
  })

  it("natively: Spectral's facets on the operations of `paths`; under Redocly: path item and operation lists", () => {
    expect(runBoth(rule("operation-parameters"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/post/parameters/1 A parameter in this operation already exposes the same combination of "name" and "in" values.",
          "/paths//a/post/parameters/5 A parameter in this operation already exposes the same combination of "name" and "in" values.",
          "/paths//a/post/parameters Operation must not have both "in:body" and "in:formData" parameters.",
          "/paths//a/post/parameters/3 Operation must not have more than a single instance of the "in:body" parameter.",
        ],
        "redocly": [
          "/paths//a/parameters/1 Paths must have unique \`name\` + \`in\` parameters.
      Repeats of \`in:path\` + \`name:p\`.",
          "/paths//a/post/parameters/1 Operations must have unique \`name\` + \`in\` parameters. Repeats of \`in:query\` + \`name:q\`.",
          "/paths//a/post/parameters/5 Operations must have unique \`name\` + \`in\` parameters. Repeats of \`in:query\` + \`name:q\`.",
        ],
      }
    `)
  })

  it("natively checks only the facets the cells name", () => {
    expect(runNative(rule("operation-parameters"), doc, { facets: ["single-body"] })).toMatchInlineSnapshot(`
      [
        "/paths//a/post/parameters/3 Operation must not have more than a single instance of the "in:body" parameter.",
      ]
    `)
    expect(runNative(rule("operation-parameters"), doc, { facets: ["body-formdata"] })).toMatchInlineSnapshot(`
      [
        "/paths//a/post/parameters Operation must not have both "in:body" and "in:formData" parameters.",
      ]
    `)
  })
})

describe("operation-success-response", () => {
  const paths = {
    "/a": {
      get: { responses: { "302": { description: "x" } } },
      put: { responses: { "2XX": { description: "x" } } },
      post: { responses: { default: { description: "x" } } },
      patch: { responses: { "400": { description: "x" } } },
      delete: { responses: null },
      head: {},
    },
  }
  const doc3 = openapi("3.1.0", { paths, webhooks: { hook: { post: { responses: { "400": { description: "x" } } } } } })

  it("natively 2xx or 3xx (Spectral); under Redocly 2XX or default (`Paths > Responses`)", () => {
    expect(runBoth(rule("operation-success-response"), doc3)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/post/responses@key Operation must have at least one 2xx or 3xx response.",
          "/paths//a/patch/responses@key Operation must have at least one 2xx or 3xx response.",
          "/paths//a/delete/responses@key Operation must have at least one 2xx or 3xx response.",
        ],
        "redocly": [
          "/paths//a/get/responses@key Operation must have at least one \`2XX\` response.",
          "/paths//a/patch/responses@key Operation must have at least one \`2XX\` response.",
          "/paths//a/delete/responses@key Operation must have at least one \`2XX\` response.",
        ],
      }
    `)
  })

  it("takes the options codes, allowDefault, validateWebhooks and disallowDefault", () => {
    expect(runNative(rule("operation-success-response"), doc3, { options: { codes: ["2xx"], allowDefault: true } }))
      .toMatchInlineSnapshot(`
      [
        "/paths//a/get/responses@key Operation must have at least one 2xx response.",
        "/paths//a/patch/responses@key Operation must have at least one 2xx response.",
        "/paths//a/delete/responses@key Operation must have at least one 2xx response.",
      ]
    `)
    expect(
      runNative(rule("operation-success-response"), doc3, {
        profile: "redocly",
        options: { validateWebhooks: true, disallowDefault: true },
      }),
    ).toMatchInlineSnapshot(`
      [
        "/paths//a/get/responses@key Operation must have at least one \`2XX\` response.",
        "/paths//a/post/responses@key Operation must have at least one \`2XX\` response.",
        "/paths//a/patch/responses@key Operation must have at least one \`2XX\` response.",
        "/paths//a/delete/responses@key Operation must have at least one \`2XX\` response.",
        "/webhooks/hook/post/responses@key Operation must have at least one \`2XX\` response.",
      ]
    `)
  })

  it("accepts 2XX keys natively in OpenAPI 3 only", () => {
    expect(runNative(rule("operation-success-response"), openapi("2.0", { paths }))).toMatchInlineSnapshot(`
      [
        "/paths//a/put/responses@key Operation must have at least one 2xx or 3xx response.",
        "/paths//a/post/responses@key Operation must have at least one 2xx or 3xx response.",
        "/paths//a/patch/responses@key Operation must have at least one 2xx or 3xx response.",
        "/paths//a/delete/responses@key Operation must have at least one 2xx or 3xx response.",
      ]
    `)
  })
})
