import { describe, expect, it } from "vite-plus/test"
import { errorContent } from "../../../../src/native/security/responses/error-content.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { OK, oas2, oas3, OPENAPI_3 } from "../documents.ts"

const noBody = (path: string, code: string, name: string, member = "content") => ({
  code: "response-error-content",
  message: `Error response "${code}" of operation "${name}" has no "${member}"`,
  path,
  severity: 0,
})

const json = { content: { "application/json": { schema: { type: "object" } } } }

describe("response-error-content", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(errorContent)
  })

  it.each(OPENAPI_3)("reports error responses without content in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      paths: {
        "/pets": {
          get: {
            responses: {
              "200": OK,
              "301": OK,
              "400": { description: "bad", ...json },
              "404": { description: "missing", content: {} },
              "4XX": OK,
              "500": { $ref: "#/components/responses/Error" },
              "502": { $ref: "#/components/responses/Plain" },
              "503": "broken",
              default: OK,
            },
          },
          head: { responses: { "404": OK } },
        },
      },
      components: { responses: { Error: { description: "error", ...json }, Plain: OK } },
    })
    expect(await lintWith(errorContent, text)).toEqual([
      noBody("paths./pets.get.responses.404", "404", "GET /pets"),
      noBody("paths./pets.get.responses.4XX", "4XX", "GET /pets"),
      noBody("paths./pets.get.responses.502", "502", "GET /pets"),
    ])
  })

  it.each(OPENAPI_3)("accepts error responses with content in OpenAPI %s", async (version) => {
    const text = oas3(version, {
      paths: { "/pets": { get: { responses: { "200": OK, "400": { description: "bad", ...json } } } } },
    })
    expect(await lintWith(errorContent, text)).toEqual([])
  })

  it("checks the schema of Swagger 2.0 responses", async () => {
    const paths = {
      "/pets": {
        get: { responses: { "200": OK, "400": OK, "500": { description: "e", schema: { type: "object" } } } },
      },
    }
    expect(await lintWith(errorContent, oas2({ paths }))).toEqual([
      noBody("paths./pets.get.responses.400", "400", "GET /pets", "schema"),
    ])
    expect(await lintWith(errorContent, oas2({ paths: { "/pets": { get: { responses: { "200": OK } } } } }))).toEqual(
      [],
    )
  })
})
