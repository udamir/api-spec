import { describe, expect, it } from "vite-plus/test"
import { enumeration, lines, lint, message, protoDoc } from "../proto/helpers.ts"
import { bufEnumFirstValueZero, bufEnumNoAllowAlias, bufFieldNotRequired } from "../../../src/rules/buf/structure.ts"

const doc = protoDoc({
  files: { "a.proto": { syntax: "proto2", package: "a" } },
  messages: {
    "a.M": message(
      "a.proto",
      { id: { number: 1, presence: "required" }, name: { number: 2, presence: "explicit" } },
      {
        title: "M",
      },
    ),
  },
  enums: {
    "a.Good": enumeration("a.proto", { GOOD_UNSPECIFIED: 0, GOOD_ONE: 1 }, { title: "Good" }),
    "a.Bad": enumeration("a.proto", { BAD_ONE: 1, BAD_ZERO: 0 }, { title: "Bad", options: { allow_alias: true } }),
    "a.Empty": { file: "a.proto", title: "Empty", type: "string", values: {} },
  },
})

describe("structure rules", () => {
  it("ENUM_FIRST_VALUE_ZERO points at the number of the first value", () => {
    expect(lines(lint(bufEnumFirstValueZero, doc))).toEqual([
      'components/enums/a.Bad/values/BAD_ONE/number → First enum value "BAD_ONE" should have a numeric value of 0',
    ])
  })

  it("ENUM_NO_ALLOW_ALIAS points at the option", () => {
    expect(lines(lint(bufEnumNoAllowAlias, doc))).toEqual([
      'components/enums/a.Bad/options/allow_alias → Enum option "allow_alias" on enum "Bad" must be false.',
    ])
  })

  it("FIELD_NOT_REQUIRED", () => {
    expect(lines(lint(bufFieldNotRequired, doc))).toEqual([
      'components/messages/a.M/properties/id → Field named "id" should not be required.',
    ])
  })
})
