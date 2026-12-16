import { describe, expect, it } from "vite-plus/test"
import { convertModule } from "../../../src/convert/input/module.ts"
import { Draft } from "../../../src/convert/settings/draft.ts"
import { testContext } from "../support.ts"

const run = (data: unknown) => {
  const draft = new Draft("buf.yaml", "buf")
  convertModule(testContext(), draft, data)
  return draft
}

describe("convertModule", () => {
  it("selects the used rules and categories without the excepted ones", () => {
    const draft = run({
      version: "v2",
      lint: { use: ["STANDARD", "ENUM_PASCAL_CASE", "NOPE"], except: ["FIELD_LOWER_SNAKE_CASE", "ALSO_NOPE"] },
    })
    expect(draft.selections).toEqual([
      {
        base: "recommended",
        families: ["protoapi"],
        selected: new Set(["enum-name-pascal", "enum-zero-value-unspecified"]),
      },
    ])
    expect(draft.entries.map((entry) => [entry.id, entry.outcome, entry.reason])).toEqual([
      ["ALSO_NOPE", "unconvertible", "unknown-rule"],
      ["NOPE", "unconvertible", "unknown-rule"],
      ["ENUM_PASCAL_CASE", "catalog", undefined],
      ["ENUM_ZERO_VALUE_SUFFIX", "catalog", undefined],
      ["PACKAGE_NO_IMPORT_CYCLE", "unconvertible", "no-native-equivalent"],
    ])
  })

  it("uses the version's default category", () => {
    expect(run({ version: "v1", lint: {} }).selections[0]?.selected.size).toBe(3)
    expect(run({ version: "v9", lint: {} }).selections[0]?.selected.size).toBe(3)
    expect(run({ lint: { use: "x" } }).selections[0]?.selected.size).toBe(3)
  })

  it("converts options, ignores and per-rule ignores", () => {
    const draft = run({
      version: "v2",
      lint: {
        use: ["MINIMAL"],
        enum_zero_value_suffix: "_NONE",
        service_suffix: "API",
        ignore: ["vendor/"],
        ignore_only: { ENUM_PASCAL_CASE: ["legacy"], STANDARD: ["old"], NOPE: ["x"], FIELD_LOWER_SNAKE_CASE: [] },
      },
    })
    expect(draft.settings.get("enum-zero-value-unspecified")).toEqual({ severity: "off", options: { suffix: "_NONE" } })
    expect(draft.overrides).toEqual([
      { files: ["vendor/**"], rules: { "enum-name-pascal": "off" } },
      { files: ["legacy/**"], rules: { "enum-name-pascal": "off" } },
      {
        files: ["old/**"],
        rules: { "enum-name-pascal": "off", "enum-zero-value-unspecified": "off", "field-name-snake": "off" },
      },
    ])
    expect(draft.entries.map((entry) => [entry.id, entry.outcome, entry.reason])).toEqual([
      ["ENUM_PASCAL_CASE", "catalog", undefined],
      ["enum_zero_value_suffix", "catalog", undefined],
      ["service_suffix", "unconvertible", "unsupported-option"],
    ])
    const on = run({ lint: { use: ["STANDARD"], enum_zero_value_suffix: "_X" } })
    expect(on.settings.get("enum-zero-value-unspecified")).toEqual({ severity: "on", options: { suffix: "_X" } })
  })

  it("ignores a configuration without lint settings", () => {
    expect(run({ version: "v2" }).selections).toEqual([])
    expect(run("x").selections).toEqual([])
  })
})
