/* oxlint-disable unicorn/no-thenable -- rule definitions have a `then` member */
import { describe, expect, it } from "vite-plus/test"
import { convertConfigurable } from "../../../src/convert/declarative/configurable.ts"
import { TEST_MAPPING } from "../support.ts"

const convert = (rule: Readonly<Record<string, unknown>>, section?: { families: string[]; formats: string[] }) =>
  convertConfigurable(TEST_MAPPING, rule, section)

describe("convertConfigurable", () => {
  it("converts a rule on properties with its members", () => {
    expect(
      convert({
        description: "Operation ids are camelCase",
        message: "{{property}} of {{objectName}}",
        severity: "warn",
        subject: { type: "Operation", property: "operationId" },
        assertions: { casing: "camelCase", minLength: 3 },
      }),
    ).toEqual({
      rule: {
        description: "Operation ids are camelCase",
        message: "{property} of",
        severity: "warn",
        on: ["oas:Operation", "asyncapi:Operation"],
        then: { field: "operationId", casing: "camel", minLength: 3 },
      },
      issues: [{ reason: "unsupported-message", note: "the placeholders objectName" }],
    })
  })

  it("checks the node and its keys without a property, with parent-key filters and where items", () => {
    expect(
      convert({
        subject: {
          type: "Info",
          filterInParentKeys: ["a"],
          filterOutParentKeys: ["b"],
          matchParentKeys: "^c",
        },
        where: [{ subject: { type: "Info", property: "x" }, assertions: { defined: true } }],
        assertions: { defined: true, pattern: "^x-", required: ["title", "version"] },
        suggest: ["fix"],
      }),
    ).toEqual({
      rule: {
        severity: "error",
        on: "oas:Info",
        when: [
          { field: "@key", enum: ["a"] },
          { not: { field: "@key", enum: ["b"] } },
          { field: "@key", pattern: "^c" },
          { field: "x", defined: true },
        ],
        then: [
          { defined: true },
          { keys: true, pattern: "^x-" },
          { field: "title", defined: true },
          { field: "version", defined: true },
        ],
      },
      issues: [{ reason: "unsupported-option", note: "suggest" }],
    })
    expect(convert({ subject: { type: "Info", property: ["a", "b"] }, assertions: { nonEmpty: true } })).toMatchObject({
      rule: {
        then: [
          { field: "a", nonEmpty: true },
          { field: "b", nonEmpty: true },
        ],
      },
    })
    expect(convert({ subject: { type: "Info" }, assertions: { disallowed: ["x"] } })).toMatchObject({
      rule: { then: { keys: true, disallowed: ["x"] } },
    })
  })

  it("keeps the kinds and formats of a version section", () => {
    expect(
      convert(
        { subject: { type: "Operation" }, assertions: { defined: true } },
        { families: ["openapi"], formats: ["oas3_1"] },
      ),
    ).toMatchObject({ rule: { on: "oas:Operation", formats: ["oas3_1"] } })
    expect(
      convert({ subject: { type: "Workflow" }, assertions: { defined: true } }, { families: ["arazzo"], formats: [] }),
    ).toEqual({ rule: { severity: "error", on: "arazzo:Workflow", then: { defined: true } }, issues: [] })
  })

  it("reports an unknown severity", () => {
    expect(convert({ severity: 2, subject: { type: "Info" }, assertions: { defined: true } })).toMatchObject({
      issues: [{ note: "the severity 2" }],
    })
    expect(convert({ severity: "fatal", subject: { type: "Info" }, assertions: { defined: true } })).toMatchObject({
      rule: { severity: "error" },
      issues: [{ reason: "unsupported-option", note: `the severity "fatal"` }],
    })
  })

  it("fails with the reason", () => {
    expect(convert({ assertions: { defined: true } })).toMatchObject({ note: "a rule without a subject" })
    expect(convert({ subject: { type: 1 }, assertions: { defined: true } })).toMatchObject({ note: "the node type 1" })
    expect(
      convert(
        { subject: { type: "Operation" }, assertions: { defined: true } },
        { families: ["graphapi"], formats: [] },
      ),
    ).toMatchObject({ note: `the node type "Operation" in this version` })
    expect(convert({ subject: { type: "Unknown" }, assertions: { defined: true } })).toMatchObject({
      failure: "unsupported-path",
      note: `the node type "Unknown"`,
    })
    expect(convert({ subject: { type: "Other" }, assertions: { defined: true } })).toMatchObject({
      note: `the node type "Other" in this version`,
    })
    expect(convert({ subject: { type: "Info", extra: 1 }, assertions: { defined: true } })).toMatchObject({
      note: `the subject member "extra"`,
    })
    expect(convert({ subject: { type: "Info", property: 1 }, assertions: { defined: true } })).toMatchObject({
      failure: "unsupported-option",
    })
    expect(convert({ subject: { type: "Info" }, assertions: { pattern: "(" } })).toMatchObject({
      note: `the regular expression "("`,
    })
    expect(convert({ subject: { type: "Info", matchParentKeys: "(" }, assertions: { defined: true } })).toMatchObject({
      note: `the regular expression "("`,
    })
    expect(convert({ subject: { type: "Info" }, assertions: { notPattern: 1 } })).toMatchObject({
      note: "the regular expression 1",
    })
    expect(convert({ subject: { type: "Info" }, assertions: { pattern: "[a\\_]" } })).toMatchObject({
      rule: { then: { keys: true, pattern: "/[a\\_]/" } },
    })
    expect(convert({ subject: { type: "Info" } })).toMatchObject({ note: "a rule without assertions" })
    expect(convert({ subject: { type: "Info" }, assertions: {} })).toMatchObject({ note: "a rule without assertions" })
    expect(convert({ subject: { type: "Info" }, assertions: { "plugin/check": true } })).toMatchObject({
      failure: "custom-function",
    })
    expect(convert({ subject: { type: "Info" }, assertions: { unknownAssertion: true } })).toMatchObject({
      note: `the assertion "unknownAssertion"`,
    })
    expect(convert({ subject: { type: "Info" }, assertions: { casing: "Train-Case" } })).toMatchObject({
      note: `the casing "Train-Case"`,
    })
    expect(convert({ subject: { type: "Info" }, assertions: { defined: true }, where: {} })).toMatchObject({
      note: "a where that is not a list",
    })
    expect(
      convert({
        subject: { type: "Info" },
        assertions: { defined: true },
        where: [{ subject: { type: "Operation" } }],
      }),
    ).toMatchObject({ failure: "unsupported-path" })
    expect(convert({ subject: { type: "Info" }, assertions: { defined: true }, where: [1] })).toMatchObject({
      failure: "unsupported-path",
    })
    expect(
      convert({ subject: { type: "Info" }, assertions: { defined: true }, where: [{ subject: { type: "Info" } }] }),
    ).toMatchObject({ note: "a rule without assertions" })
  })
})
