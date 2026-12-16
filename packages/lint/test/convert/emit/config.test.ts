import { describe, expect, it } from "vite-plus/test"
import { buildConfig } from "../../../src/convert/emit/config.ts"
import { Draft } from "../../../src/convert/settings/draft.ts"
import { testContext } from "../support.ts"

describe("buildConfig", () => {
  it("writes nothing for empty drafts", () => {
    expect(buildConfig(testContext(), [new Draft("a.yaml", "spectral")])).toEqual({
      config: {},
      renamed: new Map(),
      missing: [],
    })
  })

  it("merges presets, settings, declarative rules, kept rules and the lists in input order", () => {
    const first = new Draft("a.yaml", "spectral")
    first.selections.push({
      base: "spec",
      families: ["openapi"],
      selected: new Set(["operation-summary", "info-contact"]),
    })
    first.set("operation-summary", { severity: "on" })
    first.set("not-native", { severity: "warn" })
    first.rules.set("info-contact", { severity: "warn" })
    first.rules.set("own", { severity: "error" })
    first.toolSettings.set("custom", "on")
    first.toolSettings.set("own", "warn")
    first.toolSettings.set("info-license", "warn")
    first.extends.push(["a.yaml", "off"])
    first.overrides.push({ files: ["x/**"], rules: { "info-contact": "off" } })
    const second = new Draft("b.yaml", "redocly")
    second.selections.push({ base: "recommended", families: ["openapi"], selected: new Set(["operation-summary"]) })
    second.set("tag-description", { severity: "error", options: { minimum: 1 } })
    second.rules.set("info-contact", { severity: "hint" })
    second.rules.set("own", { severity: "info" })
    second.imports.push({ file: "b.yaml", dialect: "redocly" })
    second.apis.push({ name: "main", entry: "openapi.yaml" })
    const { config, renamed, missing } = buildConfig(testContext(), [first, second])
    expect(missing).toEqual(["not-native"])
    expect(renamed).toEqual(new Map([["info-contact", "custom-info-contact"]]))
    expect(config).toEqual({
      extends: ["aspec:recommended", ["a.yaml", "off"]],
      import: [{ file: "b.yaml", dialect: "redocly" }],
      rules: {
        custom: "warn",
        "custom-info-contact": { severity: "hint" },
        "info-contact": "warn",
        "operation-summary": "error",
        "operation-tags-present": "off",
        own: { severity: "info" },
        "tag-description": { severity: "error", options: { minimum: 1 } },
      },
      overrides: [{ files: ["x/**"], rules: { "info-contact": "off" } }],
      apis: [{ name: "main", entry: "openapi.yaml" }],
    })
    expect(Object.keys(config)).toEqual(["extends", "import", "rules", "overrides", "apis"])
  })

  it("numbers renamed rules when the custom name is taken too", () => {
    const draft = new Draft("a.yaml", "spectral")
    draft.set("info-contact", { severity: "warn" })
    draft.rules.set("custom-info-contact", { severity: "warn" })
    draft.rules.set("info-contact", { severity: "error" })
    const { config, renamed } = buildConfig(testContext(), [draft])
    expect(renamed).toEqual(new Map([["info-contact", "custom-info-contact-2"]]))
    expect(Object.keys(config.rules ?? {})).toEqual(["custom-info-contact", "custom-info-contact-2", "info-contact"])
  })
})
