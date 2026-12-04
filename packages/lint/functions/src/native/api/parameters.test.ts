import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../../test/native-api-support.ts"
import { API_RULES } from "./registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

describe("boolean-parameter-prefixes", () => {
  const doc3 = openapi("3.1.0", {
    paths: {
      "/a": {
        get: {
          parameters: [
            { name: "flag", in: "query", schema: { type: "boolean" } },
            { name: "isFlag", in: "query", schema: { type: "boolean" } },
            { name: "list", in: "query", schema: { type: "array", items: { type: "boolean" } } },
            { name: "c", in: "query", content: { "a/b": { schema: { type: "boolean" } } } },
          ],
        },
      },
    },
  })

  it("checks the first schema level of a parameter (3.x)", () => {
    expect(runBoth(rule("boolean-parameter-prefixes"), doc3)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/get/parameters/0/name Boolean parameter \`flag\` should have \`is\` or \`has\` prefix.",
          "/paths//a/get/parameters/3/name Boolean parameter \`c\` should have \`is\` or \`has\` prefix.",
        ],
        "redocly": [
          "/paths//a/get/parameters/0/name Boolean parameter \`flag\` should have \`is\` or \`has\` prefix.",
          "/paths//a/get/parameters/3/name Boolean parameter \`c\` should have \`is\` or \`has\` prefix.",
        ],
      }
    `)
    expect(runNative(rule("boolean-parameter-prefixes"), doc3, { options: { prefixes: ["should"] } }))
      .toMatchInlineSnapshot(`
      [
        "/paths//a/get/parameters/0/name Boolean parameter \`flag\` should have \`should\` prefix.",
        "/paths//a/get/parameters/1/name Boolean parameter \`isFlag\` should have \`should\` prefix.",
        "/paths//a/get/parameters/3/name Boolean parameter \`c\` should have \`should\` prefix.",
      ]
    `)
    expect(runNative(rule("boolean-parameter-prefixes"), doc3, { options: { prefixes: ["a", "b", "c"] } }))
      .toMatchInlineSnapshot(`
      [
        "/paths//a/get/parameters/0/name Boolean parameter \`flag\` should have \`a\`, \`b\` or \`c\` prefix.",
        "/paths//a/get/parameters/1/name Boolean parameter \`isFlag\` should have \`a\`, \`b\` or \`c\` prefix.",
        "/paths//a/get/parameters/3/name Boolean parameter \`c\` should have \`a\`, \`b\` or \`c\` prefix.",
      ]
    `)
  })

  it("checks the parameter's own type (2.0)", () => {
    const doc2 = openapi("2.0", {
      paths: {
        "/a": {
          get: {
            parameters: [
              { name: "flag", in: "query", type: "boolean" },
              { name: "hasX", in: "query", type: "boolean" },
            ],
          },
        },
      },
    })
    expect(runNative(rule("boolean-parameter-prefixes"), doc2)).toMatchInlineSnapshot(`
      [
        "/paths//a/get/parameters/0/name Boolean parameter \`flag\` should have \`is\` or \`has\` prefix.",
      ]
    `)
  })
})

describe("array-parameter-serialization", () => {
  const doc = openapi("3.1.0", {
    paths: {
      "/a": {
        get: {
          parameters: [
            { name: "a", in: "query", schema: { type: "array" } },
            { name: "b", in: "header", schema: { $ref: "#/components/schemas/List" } },
            { name: "c", in: "query", schema: { prefixItems: [] }, style: "form", explode: true },
            { name: "d", in: "query", schema: { type: "string" } },
            { name: "e", in: "query" },
            { name: "f", schema: { items: {} } },
          ],
        },
      },
    },
    components: { schemas: { List: { type: "array" } } },
  })

  it("reports array parameters without style and explode, in the configured locations", () => {
    expect(runBoth(rule("array-parameter-serialization"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/get/parameters/0 Parameter \`a\` should have \`style\` and \`explode \` fields",
          "/paths//a/get/parameters/1 Parameter \`b\` should have \`style\` and \`explode \` fields",
          "/paths//a/get/parameters/5 Parameter \`f\` should have \`style\` and \`explode \` fields",
        ],
        "redocly": [
          "/paths//a/get/parameters/0 Parameter \`a\` should have \`style\` and \`explode \` fields",
          "/paths//a/get/parameters/1 Parameter \`b\` should have \`style\` and \`explode \` fields",
          "/paths//a/get/parameters/5 Parameter \`f\` should have \`style\` and \`explode \` fields",
        ],
      }
    `)
    expect(runNative(rule("array-parameter-serialization"), doc, { options: { in: ["header"] } }))
      .toMatchInlineSnapshot(`
      [
        "/paths//a/get/parameters/1 Parameter \`b\` should have \`style\` and \`explode \` fields",
      ]
    `)
  })
})

describe("spec-no-invalid-parameter-combinations", () => {
  it("reports exclusive fields and invalid path parameters", () => {
    const doc = openapi("3.0.3", {
      paths: {
        "/a/{b}": {
          get: {
            parameters: [
              { name: "b", in: "path", schema: {}, content: {}, example: 1, examples: {} },
              { name: "{c}", in: "path", required: false },
              { name: "d", in: "query" },
            ],
            responses: { "200": { description: "x", headers: { H: { schema: {}, content: {} } } } },
          },
        },
      },
    })
    expect(runBoth(rule("spec-no-invalid-parameter-combinations"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/{b}/get/parameters/0/schema@key The \`schema\` and \`content\` fields of a Parameter Object are mutually exclusive.",
          "/paths//a/{b}/get/parameters/0/example@key The \`example\` and \`examples\` fields of a Parameter Object are mutually exclusive.",
          "/paths//a/{b}/get/parameters/0 A path parameter must have \`required: true\`.",
          "/paths//a/{b}/get/parameters/1/required A path parameter must have \`required: true\`.",
          "/paths//a/{b}/get/parameters/1/name The \`name\` of a path parameter must not contain \`{\` or \`}\`.",
          "/paths//a/{b}/get/responses/200/headers/H/schema@key The \`schema\` and \`content\` fields of a Header Object are mutually exclusive.",
        ],
        "redocly": [
          "/paths//a/{b}/get/parameters/0/schema@key The \`schema\` and \`content\` fields of a Parameter Object are mutually exclusive.",
          "/paths//a/{b}/get/parameters/0/example@key The \`example\` and \`examples\` fields of a Parameter Object are mutually exclusive.",
          "/paths//a/{b}/get/parameters/0 A path parameter must have \`required: true\`.",
          "/paths//a/{b}/get/parameters/1/required A path parameter must have \`required: true\`.",
          "/paths//a/{b}/get/parameters/1/name The \`name\` of a path parameter must not contain \`{\` or \`}\`.",
          "/paths//a/{b}/get/responses/200/headers/H/schema@key The \`schema\` and \`content\` fields of a Header Object are mutually exclusive.",
        ],
      }
    `)
  })
})

describe("shared objects", () => {
  it("are checked once (Redocly's top-level visitors)", () => {
    const parameter = { name: "p", in: "querystring" }
    const item = { parameters: [parameter], get: { parameters: [parameter] } }
    const doc = openapi("3.2.0", { paths: { "/a": item, "/b": { get: { callbacks: { c: { "{$x}": item } } } } } })
    expect(runNative(rule("spec-querystring-parameters"), doc)).toMatchInlineSnapshot(`
      [
        "/paths//a/get/parameters Parameters with \`in: querystring\` should be defined only once per path/operation parameter set.",
        "/paths//a/parameters/0 Parameters with \`in: querystring\` must use the \`content\` field.",
      ]
    `)
  })
})

describe("spec-querystring-parameters", () => {
  it("reports querystring misuse in parameter sets", () => {
    const doc = openapi("3.2.0", {
      paths: {
        "/a": {
          parameters: [
            { name: "qs", in: "querystring", schema: {}, style: "form" },
            { name: "q", in: "query" },
            { name: "h", in: "header" },
            { $ref: "#/components/parameters/QS" },
            { $ref: "#/nowhere" },
          ],
          get: {
            parameters: [
              { name: "q2", in: "query" },
              { name: "qs2", in: "querystring", content: {} },
            ],
          },
          additionalOperations: { COPY: { parameters: [{ name: "q3", in: "query" }] } },
        },
        "/b": {
          get: {
            parameters: [
              { name: "q", in: "query" },
              { name: "qs", in: "querystring", content: {} },
            ],
          },
        },
      },
      components: { parameters: { QS: { name: "qs3", in: "querystring", content: {} } } },
    })
    expect(runBoth(rule("spec-querystring-parameters"), doc)).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/parameters Parameters with \`in: querystring\` should be defined only once per path/operation parameter set.",
          "/paths//a/parameters/1 Parameters with \`in: query\` cannot be used together with \`in: querystring\` in the same operation/path parameter set.",
          "/components/parameters/QS Parameters with \`in: querystring\` cannot be used together with \`in: query\` in the same operation/path parameter set.",
          "/paths//a/get/parameters Parameters with \`in: querystring\` should be defined only once per path/operation parameter set.",
          "/paths//a/get/parameters/0 Parameters with \`in: query\` cannot be used together with \`in: querystring\` in the same operation/path parameter set.",
          "/paths//a/get/parameters/1 Parameters with \`in: querystring\` cannot be used together with \`in: query\` in the same operation/path parameter set.",
          "/paths//a/additionalOperations/COPY/parameters Parameters with \`in: querystring\` should be defined only once per path/operation parameter set.",
          "/paths//a/additionalOperations/COPY/parameters/0 Parameters with \`in: query\` cannot be used together with \`in: querystring\` in the same operation/path parameter set.",
          "/paths//a/parameters/0 Parameters with \`in: querystring\` must use the \`content\` field.",
          "/paths//a/parameters/0/schema@key The \`schema\` field must not be used with \`in: querystring\`.",
          "/paths//a/parameters/0/style@key The \`style\` field must not be used with \`in: querystring\`.",
          "/paths//b/get/parameters/1 Parameters with \`in: querystring\` cannot be used together with \`in: query\` in the same operation/path parameter set.",
        ],
        "redocly": [
          "/paths//a/parameters Parameters with \`in: querystring\` should be defined only once per path/operation parameter set.",
          "/paths//a/parameters/1 Parameters with \`in: query\` cannot be used together with \`in: querystring\` in the same operation/path parameter set.",
          "/components/parameters/QS Parameters with \`in: querystring\` cannot be used together with \`in: query\` in the same operation/path parameter set.",
          "/paths//a/get/parameters Parameters with \`in: querystring\` should be defined only once per path/operation parameter set.",
          "/paths//a/get/parameters/0 Parameters with \`in: query\` cannot be used together with \`in: querystring\` in the same operation/path parameter set.",
          "/paths//a/get/parameters/1 Parameters with \`in: querystring\` cannot be used together with \`in: query\` in the same operation/path parameter set.",
          "/paths//a/additionalOperations/COPY/parameters Parameters with \`in: querystring\` should be defined only once per path/operation parameter set.",
          "/paths//a/additionalOperations/COPY/parameters/0 Parameters with \`in: query\` cannot be used together with \`in: querystring\` in the same operation/path parameter set.",
          "/paths//a/parameters/0 Parameters with \`in: querystring\` must use the \`content\` field.",
          "/paths//a/parameters/0/schema@key The \`schema\` field must not be used with \`in: querystring\`.",
          "/paths//a/parameters/0/style@key The \`style\` field must not be used with \`in: querystring\`.",
          "/paths//b/get/parameters/1 Parameters with \`in: querystring\` cannot be used together with \`in: query\` in the same operation/path parameter set.",
        ],
      }
    `)
  })
})
