/* oxlint-disable unicorn/no-thenable -- rule definitions have a `then` member */
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { convertRuleset, rulesetState, settingSeverity } from "../../../src/convert/input/rulesets.ts"
import type { ConvertContext } from "../../../src/convert/settings/context.ts"
import { Draft } from "../../../src/convert/settings/draft.ts"
import { CWD, testContext } from "../support.ts"

const run = async (data: unknown, context: ConvertContext = testContext()) => {
  const draft = new Draft(".spectral.yaml", "spectral")
  const state = rulesetState()
  await convertRuleset({ context, draft, state }, join(CWD, ".spectral.yaml"), data)
  return { draft, state }
}

const outcomes = (draft: Draft) => draft.entries.map((entry) => [entry.id, entry.outcome, entry.reason])

describe("settingSeverity", () => {
  it("reads names, numbers and booleans", () => {
    expect(settingSeverity(true)).toBe("on")
    expect(settingSeverity(false)).toBe("off")
    expect(settingSeverity(0)).toBe("error")
    expect(settingSeverity("hint")).toBe("hint")
    expect(settingSeverity("fatal")).toBeUndefined()
    expect(settingSeverity({})).toBeUndefined()
  })
})

describe("convertRuleset", () => {
  it("extends presets in their modes and reports remote and missing rulesets", async () => {
    const { draft } = await run({
      extends: [
        ["spectral:oas", "all"],
        "https://example.com/r.yaml",
        "missing-package",
        ["spectral:asyncapi", "bad"],
        3,
      ],
    })
    expect(draft.selections.map((selection) => selection.base)).toEqual(["all"])
    expect(outcomes(draft).slice(-2)).toEqual([
      ["https://example.com/r.yaml", "unconvertible", "remote-extends"],
      ["missing-package", "unconvertible", "unknown-rule"],
    ])
  })

  it("reads extended files and packages once, in their mode", async () => {
    const context = testContext(
      {
        "base.yaml":
          "extends: ./.spectral.yaml\nrules:\n  base-rule:\n    given: $.info\n    then: { function: truthy }",
        "node_modules/pkg/index.yaml":
          "rules:\n  pkg-rule:\n    given: $.info\n    recommended: false\n    then: { function: truthy }",
      },
      { packages: { pkg: join(CWD, "node_modules/pkg/index.yaml") } },
    )
    const { draft } = await run({ extends: [["./base.yaml", "off"], "pkg"] }, context)
    expect(draft.rules.get("base-rule")).toMatchObject({ severity: "off" })
    expect(draft.rules.get("pkg-rule")).toMatchObject({ severity: "off" })
  })

  it("converts own rules: declarative, approximate, a catalog rule, or kept", async () => {
    const { draft, state } = await run({
      documentationUrl: "https://example.com/rules",
      formats: ["oas3"],
      aliases: { Info: ["$.info"] },
      rules: {
        exact: { given: "#Info", severity: "error", then: { field: "title", function: "truthy" } },
        close: { given: "$.info", message: "{{bad}}", documentationUrl: "https://x", then: { function: "truthy" } },
        enum: { given: "$..enum", severity: "hint", then: { function: "typedEnum" } },
        custom: { given: "$.info", severity: "info", then: { function: "mine" } },
        "custom-off": { given: "$.info", recommended: false, then: { function: "mine" } },
        "custom-default": { given: "$.info", then: { function: "mine" } },
        "custom-bad": { given: "$.info", severity: "fatal", then: { function: "mine" } },
      },
    })
    expect(outcomes(draft)).toEqual([
      ["exact", "declarative", undefined],
      ["close", "approximate", "unsupported-message"],
      ["enum", "approximate", undefined],
      ["custom", "unconvertible", "custom-function"],
      ["custom-off", "unconvertible", "custom-function"],
      ["custom-default", "unconvertible", "custom-function"],
      ["custom-bad", "unconvertible", "custom-function"],
    ])
    expect(draft.rules.get("exact")).toMatchObject({
      severity: "error",
      formats: ["oas3_0", "oas3_1", "oas3_2"],
      documentationUrl: "https://example.com/rules#exact",
    })
    expect(draft.rules.get("close")).toMatchObject({ documentationUrl: "https://x" })
    expect(draft.settings.get("schema-enum-matches-type")).toEqual({ severity: "hint" })
    expect(state.kept).toEqual(
      new Map([
        ["custom", "info"],
        ["custom-off", "off"],
        ["custom-default", "warn"],
        ["custom-bad", "warn"],
      ]),
    )
  })

  it("applies settings to inherited and own rules", async () => {
    const context = testContext({
      "base.yaml": [
        "rules:",
        "  own:",
        "    given: $.info",
        "    severity: error",
        "    then: { function: truthy }",
        "  own-enum:",
        "    given: $..enum",
        "    then: { function: typedEnum }",
      ].join("\n"),
    })
    const { draft, state } = await run(
      {
        extends: "./base.yaml",
        aliases: [],
        formats: "oas3",
        rules: {
          "operation-tags": "error",
          "info-contact": { severity: "hint" },
          "path-keys-no-trailing-slash": "warn",
          "unknown-rule": "off",
          own: true,
          "own-enum": "off",
          "bad-setting": { severity: { level: 1 } },
        },
      },
      context,
    )
    expect(draft.settings.get("operation-tags-present")).toEqual({ severity: "error" })
    expect(draft.settings.get("info-contact")).toEqual({ severity: "hint" })
    expect(draft.settings.get("schema-enum-matches-type")).toEqual({ severity: "warn" })
    expect(draft.rules.get("own")).toMatchObject({ severity: "error" })
    expect(state.kept).toEqual(
      new Map([
        ["path-keys-no-trailing-slash", "warn"],
        ["unknown-rule", "off"],
      ]),
    )
    expect(outcomes(draft).at(-1)).toEqual(["bad-setting", "unconvertible", "unsupported-option"])
    const off = await run({ rules: { own: { given: "$.info", then: { function: "truthy" } } } })
    expect(off.draft.rules.get("own")).toMatchObject({ severity: "warn" })
    const reset = testContext({ "base.yaml": "rules:\n  own:\n    given: $.info\n    then: { function: truthy }" })
    const changed = await run({ extends: "./base.yaml", rules: { own: "hint" } }, reset)
    expect(changed.draft.rules.get("own")).toMatchObject({ severity: "hint" })
  })

  it("converts plain overrides and reports the others", async () => {
    const { draft } = await run({
      rules: { own: { given: "$.info", then: { function: "truthy" } } },
      overrides: [
        { files: ["legacy/**"], rules: { "operation-tags": "off", own: "error", "info-contact": true } },
        { files: ["a/**"], rules: { "path-keys-no-trailing-slash": "off", "operation-tags": "nope" } },
        { files: ["b.yaml#/paths"], rules: { own: "off" } },
        { files: ["c/**"], extends: ["spectral:oas"], rules: {} },
        { files: [3], rules: {} },
        { rules: {} },
        "x",
      ],
    })
    expect(draft.overrides).toEqual([
      { files: ["legacy/**"], rules: { "operation-tags-present": "off", own: "error", "info-contact": "warn" } },
    ])
    expect(outcomes(draft).slice(1)).toEqual([
      ["path-keys-no-trailing-slash (overrides 1)", "unconvertible", "no-native-equivalent"],
      ["operation-tags (overrides 1)", "unconvertible", "unsupported-option"],
      ["overrides 2", "unconvertible", "unsupported-option"],
      ["overrides 3", "unconvertible", "unsupported-option"],
      ["overrides 4", "unconvertible", "unsupported-option"],
      ["overrides 5", "unconvertible", "unsupported-option"],
      ["overrides 6", "unconvertible", "unsupported-option"],
    ])
    const none = await run({ overrides: {} })
    expect(none.draft.overrides).toEqual([])
  })

  it("reports a ruleset that is not an object", async () => {
    const { draft } = await run([])
    expect(outcomes(draft)).toEqual([[join(CWD, ".spectral.yaml"), "unconvertible", "unsupported-option"]])
  })
})
