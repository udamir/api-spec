import { describe, expect, it } from "vite-plus/test"
import { convertPlugin } from "../../../src/convert/input/plugin.ts"
import { Draft } from "../../../src/convert/settings/draft.ts"
import { testContext } from "../support.ts"

const run = (data: unknown) => {
  const draft = new Draft("eslint.config.js", "graphql-eslint")
  convertPlugin(testContext(), draft, data)
  return draft
}

describe("convertPlugin", () => {
  it("converts a flat configuration's rule settings", () => {
    const draft = run([
      "ignored",
      {
        rules: {
          "@graphql-eslint/naming-convention": ["error", { types: "PascalCase" }],
          "@graphql-eslint/require-description": 1,
          "@graphql-eslint/known-type-names": "error",
          "@graphql-eslint/bad": "fatal",
          "@graphql-eslint/bad-list": [{}],
          "no-console": "error",
        },
      },
    ])
    expect(draft.settings).toEqual(
      new Map([
        ["type-name-pascal", { severity: "error", options: { casing: "PascalCase" } }],
        ["description-present", { severity: "warn" }],
      ]),
    )
    expect(draft.entries.map((entry) => [entry.id, entry.outcome, entry.reason])).toEqual([
      ["naming-convention", "approximate", undefined],
      ["require-description", "catalog", undefined],
      ["known-type-names", "unconvertible", "out-of-scope"],
      ["bad", "unconvertible", "unsupported-option"],
      ["bad-list", "unconvertible", "unsupported-option"],
    ])
  })

  it("converts a legacy configuration's presets and overrides", () => {
    const draft = run({
      extends: ["plugin:@graphql-eslint/schema-recommended", "eslint:recommended"],
      rules: [],
      overrides: [{ extends: "flat/operations-recommended", rules: { "@graphql-eslint/require-description": "off" } }],
    })
    expect(draft.selections).toMatchObject([{ base: "recommended", families: ["graphapi"] }])
    expect(draft.settings.get("description-present")).toEqual({ severity: "off" })
    expect(draft.entries.map((entry) => [entry.id, entry.outcome])).toContainEqual([
      "operations-recommended",
      "unconvertible",
    ])
  })
})
