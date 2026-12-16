import { describe, expect, it } from "vite-plus/test"
import { applySetting, isMapped, mappedEntry, unmappedEntry } from "../../../src/convert/settings/catalog.ts"
import { Draft } from "../../../src/convert/settings/draft.ts"
import { TEST_MAPPING, testContext } from "../support.ts"

describe("catalog settings", () => {
  it("tells mapped entries", () => {
    expect(isMapped(undefined)).toBe(false)
    expect(isMapped(TEST_MAPPING.rule("redocly", "no-ambiguous-paths"))).toBe(false)
    expect(isMapped(TEST_MAPPING.rule("redocly", "info-license"))).toBe(true)
  })

  it("reports unmapped and mapped entries", () => {
    expect(unmappedEntry("x", undefined, "in p")).toEqual({
      id: "x",
      outcome: "unconvertible",
      reason: "unknown-rule",
      note: "in p",
    })
    expect(unmappedEntry("known-type-names", TEST_MAPPING.rule("graphql-eslint", "known-type-names"))).toEqual({
      id: "known-type-names",
      outcome: "unconvertible",
      reason: "out-of-scope",
      note: "",
    })
    const similar = TEST_MAPPING.rule("spectral", "operation-description")
    if (similar === undefined) throw new Error("table")
    expect(mappedEntry(similar)).toEqual({
      id: "operation-description",
      outcome: "approximate",
      target: ["operation-description"],
      note: "close",
    })
    expect(mappedEntry(similar, ["a", "b"])).toMatchObject({
      reason: "unsupported-option",
      note: "close; options without a native option: a, b",
    })
  })

  it("applies a setting to the native rules with the mapped options", () => {
    const context = testContext()
    const draft = new Draft("eslint.config.js", "graphql-eslint")
    expect(
      applySetting(context, draft, "naming-convention", { severity: "error", options: { types: "PascalCase", z: 1 } }),
    ).toEqual(["type-name-pascal"])
    expect(draft.settings.get("type-name-pascal")).toEqual({ severity: "error", options: { casing: "PascalCase" } })
    expect(draft.entries.at(-1)).toMatchObject({ outcome: "approximate", reason: "unsupported-option" })
    expect(applySetting(context, draft, "require-description", { severity: "warn" })).toEqual(["description-present"])
    expect(draft.settings.get("description-present")).toEqual({ severity: "warn" })
    expect(draft.entries.at(-1)).toMatchObject({ outcome: "catalog" })
    expect(applySetting(context, draft, "unknown", { severity: "warn" })).toEqual([])
    expect(draft.entries.at(-1)).toMatchObject({ outcome: "unconvertible", reason: "unknown-rule" })
  })
})
