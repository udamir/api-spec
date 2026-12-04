import { describe, expect, it } from "vite-plus/test"
import { builtinRulesets, builtinRulesetsFor, protoapiRuleset } from "./builtins.ts"

describe("builtinRulesetsFor", () => {
  it("gives the built-in rulesets for auto and spectral", async () => {
    expect(await builtinRulesetsFor("auto")).toBe(builtinRulesets)
    expect(await builtinRulesetsFor("spectral")).toBe(builtinRulesets)
  })

  it("compiles the presets of another mode once, on first read", async () => {
    const promise = builtinRulesetsFor("vacuum")
    expect(builtinRulesetsFor("vacuum")).toBe(promise)
    const rulesets = await promise
    expect(Object.keys(rulesets)).toEqual(Object.keys(builtinRulesets))
    expect(rulesets["fast-lint:protoapi"]).toBe(protoapiRuleset)
    const asyncapi = rulesets["spectral:asyncapi"]
    expect(rulesets["spectral:asyncapi"]).toBe(asyncapi)
    expect(asyncapi?.rules["asyncapi-payload-examples"]?.code).toBe("json-schema-examples-valid")
    expect(rulesets["spectral:arazzo"]?.rules["arazzo-document-schema"]?.code).toBe("arazzo-structure")
  })
})
