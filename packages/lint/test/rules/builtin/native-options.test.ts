import { AspecLintError, type NativeRule } from "../../../src/core/index.ts"
import type { NativeRuleImplementation } from "../../../src/rules/native/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { nativeOptions, optionsOf } from "../../../src/rules/builtin/native-options.ts"

const implementation = (
  defaults: Readonly<Record<string, unknown>>,
  create: NativeRuleImplementation["create"],
): NativeRuleImplementation => ({ profiles: ["native"], defaults, pins: {}, create })

describe("native options", () => {
  it("reads what a value must be from the implementation's check, else from the default's type", () => {
    const checked = implementation({ scope: "all", strict: false }, ({ options }) => {
      if (typeof options["scope"] === "symbol")
        throw new AspecLintError("ruleset-invalid", '"scope" must be "root" or "all"')
      if (typeof options["strict"] === "symbol") throw new Error("broken")
      return {} as NativeRule
    })
    const unchecked = implementation(
      { names: ["a"], items: [1], none: null, count: 1, map: {}, scope: 1 },
      () => ({}) as NativeRule,
    )
    expect(optionsOf([checked, unchecked])).toEqual([
      { name: "scope", default: "all", expected: '"root" or "all"' },
      { name: "strict", default: false, expected: "a boolean" },
      { name: "names", default: ["a"], expected: "an array of strings" },
      { name: "items", default: [1], expected: "an array" },
      { name: "none", default: null, expected: "null" },
      { name: "count", default: 1, expected: "a number" },
      { name: "map", default: {}, expected: "an object" },
    ])
  })

  it("gives the options of a native rule, none for a rule without one", async () => {
    expect(await nativeOptions("tag-description")).toEqual([
      { name: "scope", default: "all", expected: '"root" or "all"' },
    ])
    expect(await nativeOptions("no-such-rule")).toEqual([])
  })
})
