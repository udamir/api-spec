import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../../test/native-api-support.ts"
import { API_RULES } from "./registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const doc = openapi("3.2.0", {
  paths: {
    "/a/{id}/{id}": {
      parameters: [
        { name: "id", in: "path" },
        { name: "id", in: "path", required: true },
        { $ref: "#/components/parameters/Extra" },
      ],
      get: {
        parameters: [{ name: "other", in: "path", required: true }, { $ref: "#/nowhere" }, { name: "q", in: "query" }],
      },
      additionalOperations: { COPY: { parameters: [] } },
    },
    "/b/{x}": {
      get: {
        callbacks: {
          cb: {
            "{$url}/{y}": {
              post: { callbacks: { inner: { "{$z}": { get: {} } } } },
            },
          },
        },
      },
      put: null,
    },
    "/c/{c}": { $ref: "#/components/pathItems/C" },
    "/d": "text",
  },
  components: {
    parameters: { Extra: { name: "extra", in: "path", required: true } },
    pathItems: { C: { get: {} } },
  },
})

describe("path-params", () => {
  it("natively Spectral's checks on `paths`; under Redocly every path item's template (with `from`)", () => {
    expect(runBoth(rule("path-params"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/{id}/{id} Path "/a/{id}/{id}" must not use parameter "{id}" multiple times.",
          "/paths//a/{id}/{id}/parameters/0 Path parameter "id" must have "required" property that is set to "true".",
          "/paths//a/{id}/{id}/parameters/1 Path parameter "id" must not be defined multiple times.",
          "/paths//a/{id}/{id}/parameters/2 Parameter "extra" must be used in path "/a/{id}/{id}".",
          "/paths//a/{id}/{id}/get/parameters/0 Parameter "other" must be used in path "/a/{id}/{id}".",
          "/paths//b/{x}/get Operation must define parameter "{x}" as expected by path "/b/{x}".",
          "/paths//c/{c}/get Operation must define parameter "{c}" as expected by path "/c/{c}".",
        ],
        "redocly": [
          "/components/parameters/Extra/name Path parameter \`extra\` is not used in the path \`/a/{id}/{id}\`. from /paths//a/{id}/{id}/parameters/2",
          "/paths//a/{id}/{id}/get/parameters/0/name Path parameter \`other\` is not used in the path \`/a/{id}/{id}\`.",
          "/paths//b/{x}/get/parameters@key The operation does not define the path parameter \`{x}\` expected by path \`/b/{x}\`.",
          "/paths//b/{x}/get/callbacks/cb/{$url}/{y}/post/parameters@key The operation does not define the path parameter \`{y}\` expected by path \`{$url}/{y}\`.",
          "/paths//b/{x}/get/callbacks/cb/{$url}/{y}/post/callbacks/inner/{$z}/get Maximum callback nesting depth (2) reached. Path parameter validation is limited beyond this depth to prevent infinite recursion.",
          "/components/pathItems/C/get/parameters@key The operation does not define the path parameter \`{c}\` expected by path \`/c/{c}\`.",
        ],
      }
    `)
  })

  it("checks a path item object written at two places once (Redocly)", () => {
    const item = { get: { parameters: [{ name: "x", in: "path", required: true }] } }
    const shared = openapi("3.1.0", {
      paths: { "/a/{x}": item, "/b": { get: { callbacks: { c: { "{$y}": item } } } } },
    })
    expect(runNative(rule("path-params"), shared, { profile: "redocly" })).toEqual([])
  })

  it.each(["undefined", "unused", "not-required", "duplicate"])("natively the %s facet alone", (facet) => {
    expect(runNative(rule("path-params"), doc, { facets: [facet] })).toMatchSnapshot()
  })
})
