import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { inputTypeSuffix } from "../../../../src/native/graphql/naming/input-type-suffix.ts"

const TEXT =
  "type Query { a(f: Filter, g: PageInput): Int }\ninput Filter { a: Int }\nextend input Filter { b: Int }\ninput PageInput { n: Int }\n"

const yaml = (name: string) =>
  `graphapi: "1.0"\nqueries:\n  a:\n    type: Int\n    args:\n      f: { $ref: "#/components/inputObjects/${name}" }\ncomponents:\n  inputObjects:\n    ${name}:\n      title: ${name}\n      type: input\n      properties:\n        a: { type: Int }\n`

describe("input-type-suffix", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(inputTypeSuffix)
  })

  it("reports input object types without the suffix, at their definitions", async () => {
    expect(await lintWith(inputTypeSuffix, TEXT)).toEqual([
      {
        code: "input-type-suffix",
        message: 'Input type "Filter" does not end with "Input"',
        path: "components.inputObjects.Filter",
        severity: 1,
      },
    ])
  })

  it("takes the suffix from its option; an empty suffix accepts every name", async () => {
    expect(await lintWith(inputTypeSuffix, TEXT, { options: { suffix: "Filter" } })).toEqual([
      {
        code: "input-type-suffix",
        message: 'Input type "PageInput" does not end with "Filter"',
        path: "components.inputObjects.PageInput",
        severity: 1,
      },
    ])
    expect(await lintWith(inputTypeSuffix, TEXT, { options: { suffix: "" } })).toEqual([])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(inputTypeSuffix, yaml("Filter"), { file: "api.yaml" })).toEqual([
      {
        code: "input-type-suffix",
        message: 'Input type "Filter" does not end with "Input"',
        path: "components.inputObjects.Filter",
        severity: 1,
      },
    ])
    expect(await lintWith(inputTypeSuffix, yaml("FilterInput"), { file: "api.yaml" })).toEqual([])
  })
})
