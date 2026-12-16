import { describe, expect, it } from "vite-plus/test"
import { componentNameValid } from "../../../../src/native/openapi/structure/component-name-valid.ts"
import { mediaTypeValid } from "../../../../src/native/openapi/structure/media-type-valid.ts"
import { responseCodeValid } from "../../../../src/native/openapi/structure/response-code-valid.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("structure rules", () => {
  it("behave as their examples say", async () => {
    for (const rule of [componentNameValid, mediaTypeValid, responseCodeValid]) await expectExamples(rule)
  })

  it("component-name-valid skips extensions and non-map members", async () => {
    const doc =
      "openapi: 3.0.3\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  x-a b: { 'c d': 1 }\n  schemas: 3\n  headers: { 'a/b': {} }\n"
    expect((await lintWith(componentNameValid, doc)).map((r) => r.path)).toEqual(["components.headers.a/b"])
  })

  it("media-type-valid checks OpenAPI 2.0 lists and skips 3.2 component names", async () => {
    const swagger =
      "swagger: '2.0'\ninfo: { title: t, version: '1' }\nconsumes: ['application/json', 'text']\nproduces: 3\npaths:\n  /a:\n    get: { produces: ['*/*', 'a/b; q=\"x y\"', 'a/b;'], responses: {} }\n"
    expect((await lintWith(mediaTypeValid, swagger)).map((r) => `${r.path}: ${r.message}`)).toEqual([
      'consumes.1: Media type "text" is not valid',
      'paths./a.get.produces.2: Media type "a/b;" is not valid',
    ])
    const v32 = "openapi: 3.2.0\ninfo: { title: t, version: '1' }\ncomponents:\n  mediaTypes: { Json: {} }\n"
    expect(await lintWith(mediaTypeValid, v32)).toEqual([])
  })

  it("response-code-valid allows ranges only in OpenAPI 3.x", async () => {
    const swagger =
      "swagger: '2.0'\ninfo: { title: t, version: '1' }\npaths:\n  /a:\n    get: { responses: { 2XX: { description: d }, default: { description: d }, x-a: 1 } }\n"
    expect((await lintWith(responseCodeValid, swagger)).map((r) => r.message)).toEqual([
      'Response code "2XX" is not valid',
    ])
  })
})
