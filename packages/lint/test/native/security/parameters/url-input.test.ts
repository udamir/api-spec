import { describe, expect, it } from "vite-plus/test"
import { urlInput } from "../../../../src/native/security/parameters/url-input.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { oas2, oas3, OK, OPENAPI_3 } from "../documents.ts"

const open = (path: string, name: string) => ({
  code: "parameter-url-input",
  message: `Parameter "${name}" accepts any URL; restrict it with "enum" or "pattern"`,
  path,
  severity: 0,
})

const hooks = (parameter: Record<string, unknown>) =>
  oas2({ paths: { "/hooks": { post: { parameters: [parameter], responses: { "200": OK } } } } })

describe("parameter-url-input", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(urlInput)
  })

  it.each(OPENAPI_3)("reports parameters that take any URL in OpenAPI %s", async (version) => {
    const parameters = [
      { name: "target", in: "query", schema: { type: "string", format: "uri" } },
      { name: "redirect_uri", in: "query", schema: { type: "string" } },
      { name: "X-Callback-Url", in: "header", schema: { type: "string", pattern: "^https://" } },
      {
        name: "next",
        in: "query",
        schema: { type: "string", format: "iri-reference", enum: ["https://a.example.com"] },
      },
      { name: "name", in: "query", schema: { type: "string", format: "email" } },
      { in: "query", schema: { type: "string", format: "uri" } },
    ]
    const text = oas3(version, { paths: { "/hooks": { post: { parameters, responses: { "200": OK } } } } })
    const results = (await lintWith(urlInput, text)).filter((result) => result.code === urlInput.id)
    expect(results).toEqual([
      open("paths./hooks.post.parameters.0", "target"),
      open("paths./hooks.post.parameters.1", "redirect_uri"),
    ])
  })

  it.each(OPENAPI_3)("accepts URLs restricted to an allow-list in OpenAPI %s", async (version) => {
    const parameters = [
      {
        name: "callbackUrl",
        in: "query",
        schema: { type: "string", format: "uri", enum: ["https://a.example.com/hook"] },
      },
    ]
    const text = oas3(version, { paths: { "/hooks": { post: { parameters, responses: { "200": OK } } } } })
    expect(await lintWith(urlInput, text)).toEqual([])
  })

  it("checks Swagger 2.0", async () => {
    expect(
      await lintWith(urlInput, hooks({ name: "callback", in: "formData", type: "string", format: "url" })),
    ).toEqual([open("paths./hooks.post.parameters.0", "callback")])
    expect(
      await lintWith(
        urlInput,
        hooks({ name: "callback", in: "formData", type: "string", format: "url", pattern: "^https://" }),
      ),
    ).toEqual([])
  })
})
