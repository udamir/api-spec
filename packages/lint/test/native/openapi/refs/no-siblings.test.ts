import { describe, expect, it } from "vite-plus/test"
import { refNoSiblings } from "../../../../src/native/openapi/refs/no-siblings.ts"
import { expectExamples, lintWith } from "../../support/lint-with.ts"

describe("ref-no-siblings", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(refNoSiblings)
  })

  it("checks OpenAPI 2.0 references and skips example data and 3.1", async () => {
    const doc =
      "swagger: '2.0'\ninfo: { title: t, version: '1' }\npaths:\n  /a:\n    get:\n      parameters: [{ $ref: '#/parameters/P', x-a: 1 }]\n      responses: { '200': { description: ok, examples: { a/b: { $ref: x, b: 1 } } } }\nparameters:\n  P: { name: p, in: query, type: string }\n"
    expect(
      (await lintWith(refNoSiblings, doc))
        .filter((r) => r.code === "ref-no-siblings")
        .map((r) => `${r.path}: ${r.message}`),
    ).toEqual(['paths./a.get.parameters.0.x-a: Member "x-a" next to "$ref" is ignored in OpenAPI 2.0'])
    const v31 =
      "openapi: 3.1.0\ninfo: { title: t, version: '1' }\npaths: {}\ncomponents:\n  schemas:\n    A: {}\n    B: { $ref: '#/components/schemas/A', description: d }\n"
    expect(await lintWith(refNoSiblings, v31)).toEqual([])
  })
})
