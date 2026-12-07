import {
  codePointCompare,
  type DocumentView,
  type ModelNode,
  type NativeReport,
  type NativeRule,
  type NativeRuleContext,
} from "../../../src/core/index.ts"
import { protoapi } from "../../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { protoapiRuleName, protoapiRulesetFor } from "../../../src/rules/buf/ruleset.ts"

const rule = (name: string, ruleset = protoapiRulesetFor(undefined)): NativeRule => {
  const found = ruleset.rules[name]
  if (found?.type !== "native") throw new Error(name)
  return found
}

/** A document view without locations. */
const view = (document: unknown): DocumentView =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the functions read `getRangeForJsonPath` only
  ({ data: document, getRangeForJsonPath: () => undefined }) as unknown as DocumentView

/** The reports of a rule's v1 check on a document (its function at the root). */
const check = (native: NativeRule, document: unknown): NativeReport[] => {
  const reports: NativeReport[] = []
  const context = { report: (report: NativeReport) => reports.push(report), document: view(document) }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the check reads `report` and `document` only
  native.check?.({ value: document } as ModelNode, context as unknown as NativeRuleContext, undefined)
  return reports
}

describe("protoapiRulesetFor", () => {
  it("names rules after buf IDs and keeps the ID as an alias", () => {
    expect(protoapiRuleName("FIELD_LOWER_SNAKE_CASE")).toBe("protoapi-field-lower-snake-case")
    const ruleset = protoapiRulesetFor(undefined)
    expect(ruleset).toMatchObject({
      name: "aspec:protoapi",
      formats: [protoapi],
      aliases: {},
      locationOverrides: [],
    })
    expect(Object.keys(ruleset.rules)).toHaveLength(46)
    expect(ruleset.rules["protoapi-protovalidate"]).toBeUndefined()
    expect(rule("protoapi-field-lower-snake-case")).toEqual({
      type: "native",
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
      on: ["proto:Document"],
      needs: "raw",
      options: {},
      families: ["protoapi"],
      route: "document",
      check: expect.any(Function),
      tree: expect.objectContaining({
        id: "protoapi-field-lower-snake-case",
        kinds: ["proto:Field", "proto:Extension"],
      }),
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
    expect(field.options).toEqual({ serviceSuffix: "API", files: ["a.proto"] })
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
    const every = protoapiRulesetFor(
      {
        version: "v2",
        use: ["FIELD_LOWER_SNAKE_CASE"],
        ignore: ["vendor"],
        ignoreOnly: { FIELD_LOWER_SNAKE_CASE: ["legacy"] },
        allowCommentIgnores: true,
      },
      { files: ["legacy/a.proto", "vendor/b.proto", "c.proto"] },
    )
    expect(check(rule("protoapi-field-lower-snake-case", every), document).map((report) => report.path)).toEqual([
      ["components", "messages", "c.C", "properties", "BadName"],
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
