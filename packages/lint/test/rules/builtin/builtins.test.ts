import { describe, expect, it } from "vite-plus/test"
import { builtinRulesets, builtinRulesetsFor, protoapiRuleset } from "../../../src/rules/builtin/builtins.ts"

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
    expect(rulesets["aspec:protoapi"]).toBe(protoapiRuleset)
    const asyncapi = rulesets["spectral:asyncapi"]
    expect(rulesets["spectral:asyncapi"]).toBe(asyncapi)
    // vacuum's JSON Schema mode rules cover no API cells: AsyncAPI 2 keeps Spectral's id
    expect(asyncapi?.rules["asyncapi-payload-examples"]?.code).toBe("asyncapi-payload-examples")
    expect(asyncapi?.rules["asyncapi-3-tag-description"]?.code).toBe("asyncapi-3-tag-description")
    expect(rulesets["spectral:arazzo"]?.rules["arazzo-document-schema"]?.code).toBe("arazzo-structure")
  })
})
