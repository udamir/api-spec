import { describe, expect, it } from "vite-plus/test"
import { Draft } from "../../../src/convert/settings/draft.ts"
import { applyPreset, basePreset, presetDeltas } from "../../../src/convert/settings/presets.ts"
import { testContext } from "../support.ts"

describe("presets", () => {
  it("selects the preset's recommended members and reports the unmapped ones", () => {
    const context = testContext()
    const draft = new Draft(".spectral.yaml", "spectral")
    applyPreset(context, draft, "spectral:oas", "recommended")
    expect(draft.selections).toEqual([
      { base: "recommended", families: ["openapi"], selected: new Set(["operation-tags-present"]) },
    ])
    expect([...draft.presetGaps]).toEqual(["path-keys-no-trailing-slash"])
    expect(draft.entries.map((entry) => [entry.id, entry.outcome])).toEqual([
      ["operation-tags", "catalog"],
      ["path-keys-no-trailing-slash", "unconvertible"],
      ["spectral:oas", "catalog"],
    ])
    expect(draft.entries.at(-1)).toMatchObject({ target: ["aspec:recommended"] })
  })

  it("selects every member with `all`, uses the preset's native preset, and members of another preset", () => {
    const context = testContext()
    const all = new Draft(".spectral.yaml", "spectral")
    applyPreset(context, all, "spectral:oas", "all")
    expect(all.selections[0]?.selected).toEqual(new Set(["operation-tags-present", "info-contact"]))
    const asyncapi = new Draft(".spectral.yaml", "spectral")
    applyPreset(context, asyncapi, "spectral:asyncapi", "recommended")
    expect(asyncapi.selections[0]).toMatchObject({ base: "all", selected: new Set(["channel-tags"]) })
    const module = new Draft("buf.yaml", "buf")
    applyPreset(context, module, "DEFAULT", "recommended")
    expect(module.selections[0]?.selected.size).toBe(3)
  })

  it("reports unknown, out-of-scope and switched-off presets", () => {
    const context = testContext()
    const draft = new Draft(".spectral.yaml", "spectral")
    applyPreset(context, draft, "spectral:nope", "recommended")
    applyPreset(context, draft, "spectral:arazzo", "recommended")
    applyPreset(context, draft, "spectral:oas", "off")
    expect(draft.entries).toEqual([
      {
        file: ".spectral.yaml",
        tool: "spectral",
        id: "spectral:nope",
        outcome: "unconvertible",
        reason: "unknown-rule",
        note: "an unknown preset",
      },
      {
        file: ".spectral.yaml",
        tool: "spectral",
        id: "spectral:arazzo",
        outcome: "unconvertible",
        reason: "out-of-scope",
        note: "not mapped",
      },
      {
        file: ".spectral.yaml",
        tool: "spectral",
        id: "spectral:oas",
        outcome: "catalog",
        note: "extended with its rules off",
      },
    ])
    expect(draft.selections).toEqual([])
  })

  it("picks the widest base", () => {
    expect(basePreset([])).toBeUndefined()
    expect(basePreset(["spec", "recommended"])).toBe("recommended")
    expect(basePreset(["all", "spec"])).toBe("all")
  })

  it("turns off what the selections lack in their API types and on what the base lacks", () => {
    const context = testContext()
    const draft = new Draft(".spectral.yaml", "spectral")
    draft.selections.push({
      base: "recommended",
      families: ["openapi"],
      selected: new Set(["info-contact", "not-native"]),
    })
    expect(presetDeltas(context, "recommended", [draft])).toEqual(
      new Map([
        ["operation-summary", { severity: "off" }],
        ["operation-tags-present", { severity: "off" }],
        ["info-contact", { severity: "on" }],
      ]),
    )
  })
})
