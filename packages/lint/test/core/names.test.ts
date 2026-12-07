import { describe, expect, it } from "vite-plus/test"
import { LEGACY_PRESET_NAMESPACE, PRESET_NAMESPACE, presetName } from "../../src/core/names.ts"

describe("presetName", () => {
  it("maps the legacy fast-lint: presets to aspec: and leaves other names alone", () => {
    expect([PRESET_NAMESPACE, LEGACY_PRESET_NAMESPACE]).toEqual(["aspec", "fast-lint"])
    expect(presetName("fast-lint:all")).toBe("aspec:all")
    expect(presetName("fast-lint:protoapi")).toBe("aspec:protoapi")
    expect(presetName("aspec:recommended")).toBe("aspec:recommended")
    expect(presetName("spectral:oas")).toBe("spectral:oas")
    expect(presetName("rules/fast-lint:x.yaml")).toBe("rules/fast-lint:x.yaml")
  })
})
