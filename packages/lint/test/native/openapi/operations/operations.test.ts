import { describe, expect, it } from "vite-plus/test"
import { operationDescription } from "../../../../src/native/openapi/operations/description.ts"
import { operationIdPresent } from "../../../../src/native/openapi/operations/id-present.ts"
import { operationIdUnique } from "../../../../src/native/openapi/operations/id-unique.ts"
import { operationIdUrlSafe } from "../../../../src/native/openapi/operations/id-url-safe.ts"
import { operationResponseClientError } from "../../../../src/native/openapi/operations/response-client-error.ts"
import { operationResponseSuccess } from "../../../../src/native/openapi/operations/response-success.ts"
import { operationSummary } from "../../../../src/native/openapi/operations/summary.ts"
import { operationTagDeclared } from "../../../../src/native/openapi/operations/tag-declared.ts"
import { operationTagsPresent } from "../../../../src/native/openapi/operations/tags-present.ts"
import { pathsDocument, swaggerDocument } from "../../../../src/native/openapi/support/operation.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

const RULES = [
  operationIdPresent,
  operationIdUnique,
  operationIdUrlSafe,
  operationResponseSuccess,
  operationResponseClientError,
  operationTagsPresent,
  operationTagDeclared,
  operationSummary,
  operationDescription,
]

const messages = async (rule: (typeof RULES)[number], text: string): Promise<string[]> =>
  (await lintWith(rule, text)).map((result) => `${result.path}: ${result.message}`)

describe("operation rules", () => {
  it("behave as their examples say", async () => {
    for (const rule of RULES) await expectExamples(rule)
  })

  it("name callback operations and OpenAPI 3.2 additional operations", async () => {
    const doc = pathsDocument(
      [
        "  /a:",
        "    additionalOperations:",
        "      COPY: { operationId: a, responses: {} }",
        "    get:",
        "      operationId: a",
        "      responses: {}",
        "      callbacks:",
        "        cb:",
        "          '{$request.body#/url}':",
        "            post: { operationId: a, responses: { '200': { description: ok } } }",
        "",
      ].join("\n"),
      "3.2.0",
    )
    expect(await messages(operationIdUnique, doc)).toEqual([
      'paths./a.get.callbacks.cb.{$request.body#/url}.post.operationId: Operation ID "a" is also used by "COPY /a"',
      'paths./a.get.operationId: Operation ID "a" is also used by "COPY /a"',
    ])
    expect(await messages(operationResponseSuccess, doc)).toEqual([
      'paths./a.additionalOperations.COPY.responses: Operation "COPY /a" defines no 2xx or 3xx response',
      'paths./a.get.responses: Operation "GET /a" defines no 2xx or 3xx response',
    ])
  })

  it("skip operations that are not objects or have no responses map", async () => {
    const doc = swaggerDocument(
      "  /a:\n    get: []\n    put: { operationId: 3, responses: 3, tags: [3] }\n",
      "tags: [{ name: x }, 3]\n",
    )
    for (const rule of [operationIdUnique, operationIdUrlSafe, operationResponseSuccess, operationTagDeclared])
      expect(await lintWith(rule, doc)).toEqual([])
    expect(await messages(operationIdPresent, doc)).toEqual(['paths./a.put: Operation "PUT /a" has no "operationId"'])
    expect(await messages(operationSummary, doc)).toEqual(['paths./a.put: Operation "PUT /a" has no "summary"'])
  })

  it("reads null members as missing and tags without a top-level list", async () => {
    const doc = pathsDocument("  /a:\n    get: { summary: null, tags: [x], responses: {} }\n")
    expect(await messages(operationSummary, doc)).toEqual(['paths./a.get: Operation "GET /a" has no "summary"'])
    expect(await messages(operationTagDeclared, doc)).toEqual([
      'paths./a.get.tags.0: Tag "x" is not defined in the root "tags"',
    ])
  })
})

describe("operation-tag-declared without tags", () => {
  it("skips an operation without tags", async () => {
    const doc = pathsDocument("  /a:\n    get: { responses: {} }\n", "3.1.0", "tags: [{ name: a }]\n")
    expect(await messages(operationTagDeclared, doc)).toEqual([])
  })
})
