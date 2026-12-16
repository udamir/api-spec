import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { deprecationReasonPresent } from "../../../../src/native/graphql/descriptions/deprecation-reason-present.ts"
import { lintRanges } from "../support.ts"

const yaml = (reason: string) =>
  `graphapi: "1.0"\nqueries:\n  a:\n    type: Int\n    deprecation: { reason: "${reason}" }\n`

describe("deprecation-reason-present", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(deprecationReasonPresent)
  })

  it("reports deprecations without a reason, a null reason or a blank one", async () => {
    const text = [
      "type Query {",
      '  a(x: Int @deprecated, y: Int @deprecated(reason: "Use z."), z: Int): Int @deprecated(reason: null)',
      '  b: Int @deprecated(reason: "  ")',
      '  c: Int @deprecated(reason: "Use a.")',
      "  d: Int @tag",
      "}",
      'input FilterInput { old: Int @deprecated new: Int @deprecated(reason: """Use name.""") }',
      "enum Role { ADMIN @deprecated USER }",
      "directive @tag on FIELD_DEFINITION",
      "directive @limit(max: Int @deprecated) on FIELD_DEFINITION",
    ].join("\n")
    expect(await lintWith(deprecationReasonPresent, text)).toEqual([
      {
        code: "deprecation-reason-present",
        message: 'Deprecated argument "max" of "@limit" gives no reason',
        path: "components.directives.limit.args.max",
        severity: 1,
      },
      {
        code: "deprecation-reason-present",
        message: 'Deprecated enum value "ADMIN" of "Role" gives no reason',
        path: "components.enums.Role.values.ADMIN",
        severity: 1,
      },
      {
        code: "deprecation-reason-present",
        message: 'Deprecated input field "FilterInput.old" gives no reason',
        path: "components.inputObjects.FilterInput.properties.old",
        severity: 1,
      },
      {
        code: "deprecation-reason-present",
        message: 'Deprecated field "Query.a" gives no reason',
        path: "queries.a",
        severity: 1,
      },
      {
        code: "deprecation-reason-present",
        message: 'Deprecated argument "x" of "Query.a" gives no reason',
        path: "queries.a.args.x",
        severity: 1,
      },
      {
        code: "deprecation-reason-present",
        message: 'Deprecated field "Query.b" gives no reason',
        path: "queries.b",
        severity: 1,
      },
    ])
  })

  it("points at the directive", async () => {
    expect(await lintRanges(deprecationReasonPresent, "type Query {\n  a: Int @deprecated\n}\n")).toEqual([
      {
        message: 'Deprecated field "Query.a" gives no reason',
        path: "queries.a",
        range: { start: { line: 1, character: 10 }, end: { line: 1, character: 20 } },
      },
    ])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(deprecationReasonPresent, yaml(""), { file: "api.yaml" })).toEqual([
      {
        code: "deprecation-reason-present",
        message: 'Deprecated field "Query.a" gives no reason',
        path: "queries.a",
        severity: 1,
      },
    ])
    expect(await lintWith(deprecationReasonPresent, yaml("Use b."), { file: "api.yaml" })).toEqual([])
  })
})
