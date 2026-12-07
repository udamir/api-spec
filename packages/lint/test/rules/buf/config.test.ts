import { describe, expect, it } from "vite-plus/test"
import { bufOptions, type BufLintConfig, ignoreOnlyByRule, selectedRules } from "../../../src/rules/buf/config.ts"

const config = (fields: Partial<BufLintConfig> = {}): BufLintConfig => ({
  version: "v1",
  allowCommentIgnores: false,
  ...fields,
})

describe("selectedRules", () => {
  it("uses buf's defaults per version when `use` is absent", () => {
    const v1 = selectedRules(config())
    const v2 = selectedRules(config({ version: "v2" }))
    expect(v1.has("ENUM_ZERO_VALUE_SUFFIX")).toBe(true)
    expect(v1.has("COMMENT_FIELD")).toBe(false)
    expect(v2.has("FIELD_NOT_REQUIRED")).toBe(true)
    expect(v1.has("FIELD_NOT_REQUIRED")).toBe(false)
    expect(v1.size).toBe(selectedRules(config({ use: ["DEFAULT"] })).size)
  })

  it("selects rule IDs and categories, minus `except`", () => {
    const selected = selectedRules(config({ use: ["MINIMAL", "COMMENT_FIELD"], except: ["PACKAGE_DEFINED"] }))
    expect([...selected].sort()).toEqual([
      "COMMENT_FIELD",
      "DIRECTORY_SAME_PACKAGE",
      "PACKAGE_DIRECTORY_MATCH",
      "PACKAGE_SAME_DIRECTORY",
    ])
    expect([...selectedRules(config({ version: "v1beta1", use: ["FILE_LAYOUT"] }))].sort()).toEqual([
      "DIRECTORY_SAME_PACKAGE",
      "PACKAGE_DIRECTORY_MATCH",
      "PACKAGE_SAME_DIRECTORY",
    ])
  })

  it("rejects unknown rules and categories", () => {
    expect(() => selectedRules(config({ use: ["NOPE"] }))).toThrow(
      'buf.yaml lint: "NOPE" is not a known rule or category',
    )
    expect(() => selectedRules(config({ use: ["FILE_LAYOUT"] }))).toThrow('"FILE_LAYOUT" is not a known rule')
  })
})

describe("ignoreOnlyByRule", () => {
  it("expands categories to the rules of the version", () => {
    const map = ignoreOnlyByRule(config({ ignoreOnly: { MINIMAL: ["a"], PACKAGE_DEFINED: ["b"] } }))
    expect(map.get("PACKAGE_DEFINED")).toEqual(["a", "b"])
    expect(map.get("DIRECTORY_SAME_PACKAGE")).toEqual(["a"])
    expect(ignoreOnlyByRule(config()).size).toBe(0)
  })
})

describe("bufOptions", () => {
  it("passes the options the config sets, and the files", () => {
    expect(bufOptions(config(), undefined)).toEqual({})
    expect(
      bufOptions(
        config({
          enumZeroValueSuffix: "_NONE",
          serviceSuffix: "API",
          rpcAllowSameRequestResponse: true,
          rpcAllowGoogleProtobufEmptyRequests: false,
          rpcAllowGoogleProtobufEmptyResponses: true,
        }),
        ["a.proto"],
      ),
    ).toEqual({
      enumZeroValueSuffix: "_NONE",
      serviceSuffix: "API",
      rpcAllowSameRequestResponse: true,
      rpcAllowGoogleProtobufEmptyRequests: false,
      rpcAllowGoogleProtobufEmptyResponses: true,
      files: ["a.proto"],
    })
  })
})
