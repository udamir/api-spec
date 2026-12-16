import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { enumValueUpper } from "../../../../src/native/graphql/naming/enum-value-upper.ts"

const yaml = (value: string) =>
  `graphapi: "1.0"\nqueries:\n  s:\n    $ref: "#/components/enums/Status"\ncomponents:\n  enums:\n    Status:\n      title: Status\n      type: enum\n      values:\n        ${value}: {}\n`

describe("enum-value-upper", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(enumValueUpper)
  })

  it("checks the values of enum definitions and extensions", async () => {
    const text = "type Query { s: Status }\nenum Status { ACTIVE V2_BETA Closed }\nextend enum Status { on_hold }\n"
    expect(await lintWith(enumValueUpper, text)).toEqual([
      {
        code: "enum-value-upper",
        message: 'Enum value "Closed" of "Status" is not UPPER_SNAKE_CASE',
        path: "components.enums.Status.values.Closed",
        severity: 1,
      },
      {
        code: "enum-value-upper",
        message: 'Enum value "on_hold" of "Status" is not UPPER_SNAKE_CASE',
        path: "components.enums.Status.values.on_hold",
        severity: 1,
      },
    ])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(enumValueUpper, yaml("active"), { file: "api.yaml" })).toEqual([
      {
        code: "enum-value-upper",
        message: 'Enum value "active" of "Status" is not UPPER_SNAKE_CASE',
        path: "components.enums.Status.values.active",
        severity: 1,
      },
    ])
    expect(await lintWith(enumValueUpper, yaml("ACTIVE"), { file: "api.yaml" })).toEqual([])
  })
})
