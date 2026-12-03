import { codePointCompare, type FunctionContext, type SpectralRule } from "@fast-lint/core"
import { bufFieldLowerSnakeCase } from "@fast-lint/functions"
import { protoapi } from "@fast-lint/model"
import { describe, expect, it } from "vite-plus/test"
import { protoapiRuleName, protoapiRulesetFor } from "./ruleset.ts"

const rule = (name: string, ruleset = protoapiRulesetFor(undefined)): SpectralRule => {
  const found = ruleset.rules[name]
  if (found?.type !== "spectral") throw new Error(name)
  return found
}

describe("protoapiRulesetFor", () => {
  it("names rules after buf IDs and keeps the ID as an alias", () => {
    expect(protoapiRuleName("FIELD_LOWER_SNAKE_CASE")).toBe("protoapi-field-lower-snake-case")
    const ruleset = protoapiRulesetFor(undefined)
    expect(ruleset).toMatchObject({
      name: "fast-lint:protoapi",
      formats: [protoapi],
      aliases: {},
      locationOverrides: [],
    })
    expect(Object.keys(ruleset.rules)).toHaveLength(46)
    expect(ruleset.rules["protoapi-protovalidate"]).toBeUndefined()
    expect(rule("protoapi-field-lower-snake-case")).toEqual({
      type: "spectral",
      name: "protoapi-field-lower-snake-case",
      description: "Checks that field names are lower_snake_case.",
      message: "{{error}}",
      severity: 0,
      enabled: true,
      recommended: true,
      formats: [protoapi],
      documentationUrl: "https://buf.build/docs/lint/rules/#field_lower_snake_case",
      aliases: ["FIELD_LOWER_SNAKE_CASE"],
      categories: ["BASIC", "DEFAULT", "STANDARD"],
      given: [{ formats: null, expressions: ["$"] }],
      // oxlint-disable-next-line unicorn/no-thenable -- the IR names the clauses `then`
      then: [{ function: bufFieldLowerSnakeCase, functionName: "bufFieldLowerSnakeCase", functionOptions: {} }],
      resolved: false,
    })
    expect(rule("protoapi-comment-field")).toMatchObject({
      enabled: false,
      recommended: false,
      categories: ["COMMENTS"],
    })
  })

  it("applies use, except, options, files and ignores", () => {
    const ruleset = protoapiRulesetFor(
      {
        version: "v2",
        use: ["COMMENTS", "FIELD_LOWER_SNAKE_CASE"],
        except: ["COMMENT_ONEOF"],
        ignore: ["vendor"],
        ignoreOnly: { FIELD_LOWER_SNAKE_CASE: ["legacy"] },
        allowCommentIgnores: true,
        serviceSuffix: "API",
      },
      { files: ["a.proto"] },
    )
    const enabled = Object.values(ruleset.rules)
      .filter((r) => r.enabled === true)
      .map((r) => r.aliases?.[0] ?? r.name)
    expect(enabled.sort(codePointCompare)).toEqual([
      "COMMENT_ENUM",
      "COMMENT_ENUM_VALUE",
      "COMMENT_FIELD",
      "COMMENT_MESSAGE",
      "COMMENT_RPC",
      "COMMENT_SERVICE",
      "FIELD_LOWER_SNAKE_CASE",
    ])
    const field = rule("protoapi-field-lower-snake-case", ruleset)
    const clause = field.then[0]
    expect(clause?.functionOptions).toEqual({ serviceSuffix: "API", files: ["a.proto"] })
    expect(clause?.function).not.toBe(bufFieldLowerSnakeCase)
    const document = {
      protoapi: "0.1",
      files: { "legacy/a.proto": {}, "vendor/b.proto": {}, "c.proto": {} },
      components: {
        messages: {
          "a.A": { file: "legacy/a.proto", properties: { BadName: { type: "string" } } },
          "b.B": { file: "vendor/b.proto", properties: { BadName: { type: "string" } } },
          "c.C": { file: "c.proto", properties: { BadName: { type: "string" } } },
        },
      },
    }
    const context = { path: [], document: { data: document } } as unknown as FunctionContext
    const results = clause?.function(document, { files: ["legacy/a.proto", "vendor/b.proto", "c.proto"] }, context)
    expect(results).toEqual([
      expect.objectContaining({ path: ["components", "messages", "c.C", "properties", "BadName"] }),
    ])
  })

  it("has no categories for a rule the version does not have", () => {
    const ruleset = protoapiRulesetFor({ version: "v1beta1", allowCommentIgnores: false })
    expect(rule("protoapi-field-not-required", ruleset)).toMatchObject({
      enabled: false,
      recommended: false,
      categories: [],
    })
  })
})
