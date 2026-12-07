import { describe, expect, it } from "vite-plus/test"
import { openapi, runBoth, runNative } from "../../native-api-support.ts"
import { API_RULES } from "../../../../src/rules/native/api/registry.ts"

const rule = (id: string) => {
  const found = API_RULES[id]
  if (found === undefined) throw new Error(id)
  return found
}

const options = { allowedValues: ["application/json"] }
const content = (mime: string) => ({ content: { [mime]: {} } })

const doc = openapi("3.1.0", {
  paths: {
    "/a": {
      post: {
        requestBody: content("text/plain"),
        responses: { "200": { description: "x", ...content("text/html") } },
        callbacks: {
          cb: {
            "{$url}": {
              post: {
                requestBody: content("text/csv"),
                responses: { "200": { description: "x", ...content("text/xml") } },
              },
            },
          },
        },
      },
    },
  },
  webhooks: {
    hook: {
      post: { requestBody: content("image/png"), responses: { "200": { description: "x", ...content("image/gif") } } },
    },
  },
})

describe("request-mime-type and response-mime-type", () => {
  it("check what the consumer sends and receives", () => {
    expect(runBoth(rule("request-mime-type"), doc, { options })).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/post/requestBody/content/text/plain@key Media type "text/plain" is not allowed; allowed: "application/json"",
          "/paths//a/post/callbacks/cb/{$url}/post/responses/200/content/text/xml@key Media type "text/xml" is not allowed; allowed: "application/json"",
          "/webhooks/hook/post/responses/200/content/image/gif@key Media type "image/gif" is not allowed; allowed: "application/json"",
        ],
        "redocly": [
          "/paths//a/post/requestBody/content/text/plain@key Mime type "text/plain" is not allowed",
          "/paths//a/post/callbacks/cb/{$url}/post/responses/200/content/text/xml@key Mime type "text/xml" is not allowed",
          "/webhooks/hook/post/responses/200/content/image/gif@key Mime type "image/gif" is not allowed",
        ],
      }
    `)
    expect(runBoth(rule("response-mime-type"), doc, { options })).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/post/responses/200/content/text/html@key Media type "text/html" is not allowed; allowed: "application/json"",
          "/paths//a/post/callbacks/cb/{$url}/post/requestBody/content/text/csv@key Media type "text/csv" is not allowed; allowed: "application/json"",
          "/webhooks/hook/post/requestBody/content/image/png@key Media type "image/png" is not allowed; allowed: "application/json"",
        ],
        "redocly": [
          "/paths//a/post/responses/200/content/text/html@key Mime type "text/html" is not allowed",
          "/paths//a/post/callbacks/cb/{$url}/post/requestBody/content/text/csv@key Mime type "text/csv" is not allowed",
          "/webhooks/hook/post/requestBody/content/image/png@key Mime type "image/png" is not allowed",
        ],
      }
    `)
  })

  it("check `consumes` and `produces` in OpenAPI 2.0 (Redocly below the object, not the list)", () => {
    const swagger = openapi("2.0", {
      consumes: ["text/plain", "application/json"],
      produces: "text/plain",
      paths: { "/a": { get: { produces: ["text/html", 3] } } },
    })
    expect(runBoth(rule("request-mime-type"), swagger, { options })).toMatchInlineSnapshot(`
      {
        "native": [
          "/consumes/0@key Media type "text/plain" is not allowed; allowed: "application/json"",
        ],
        "redocly": [
          "/0@key Mime type "text/plain" is not allowed",
        ],
      }
    `)
    expect(runBoth(rule("response-mime-type"), swagger, { options })).toMatchInlineSnapshot(`
      {
        "native": [
          "/paths//a/get/produces/0@key Media type "text/html" is not allowed; allowed: "application/json"",
          "/paths//a/get/produces/1@key Media type 3 is not allowed; allowed: "application/json"",
        ],
        "redocly": [
          "/paths//a/get/0@key Mime type "text/html" is not allowed",
          "/paths//a/get/1@key Mime type "3" is not allowed",
        ],
      }
    `)
  })

  it("names no allowed media type natively when the list is empty", () => {
    const swagger = openapi("2.0", { consumes: ["a/b"] })
    expect(runNative(rule("request-mime-type"), swagger, { options: { allowedValues: [] } })).toEqual([
      '/consumes/0@key Media type "a/b" is not allowed; allowed: none',
    ])
  })

  it("throw without allowedValues, as Redocly's rule does (a rule error)", () => {
    expect(runNative(rule("request-mime-type"), doc)).toEqual([
      '/paths//a/post/requestBody Rule "request-mime-type": Function "visit" threw an exception: Parameter "allowedValues" is not provided for "request-mime-type" rule',
    ])
    expect(runNative(rule("response-mime-type"), openapi("2.0", { produces: ["a/b"] }))).toEqual([
      ' Rule "response-mime-type": Function "visit" threw an exception: Parameter "allowedValues" is not provided for "response-mime-type" rule',
    ])
  })
})
