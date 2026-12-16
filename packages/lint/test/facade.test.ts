// The entries of `@api-spec/lint` re-export a curated part of the linter's modules (design chapter 16 §16.4.8): each
// value is the module's own (the build bundles one copy), and each entry exports exactly its list.

import * as core from "../src/core/index.ts"
import * as kinds from "../src/kinds/index.ts"
import * as library from "../src/linter/index.ts"
import * as embedding from "../src/linter/embedding.ts"
import * as reporters from "../src/report/index.ts"
import * as config from "../src/config/index.ts"
import { describe, expect, it } from "vite-plus/test"

const pick = (module: object, names: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(names.map((name) => [name, Reflect.get(module, name)]))

describe("@api-spec/lint entries", () => {
  it("re-export the curated library, embedding API, reporters and the command line's internals", async () => {
    const index = await import("../src/index.ts")
    expect(Object.keys(index).sort()).toEqual([
      "AspecLintError",
      "DEFAULT_RULESET",
      "VERSION",
      "createLinter",
      "explain",
      "lint",
      "loadRuleset",
    ])
    expect(index).toEqual(
      expect.objectContaining({ ...pick(library, Object.keys(index)), AspecLintError: core.AspecLintError }),
    )
    const embed = await import("../src/embed.ts")
    expect(Object.keys(embed).sort()).toEqual(Object.keys(embedding).sort())
    expect(embed).toEqual(expect.objectContaining({ ...embedding }))
    const formats = await import("../src/reporters.ts")
    expect(Object.keys(formats).sort()).toEqual(["FORMAT_NAMES", "formatResults", "isFormatName"])
    expect(formats).toEqual(expect.objectContaining(pick(reporters, Object.keys(formats))))
    const internal = await import("../src/internal.ts")
    expect(Object.keys(internal).sort()).toEqual([
      "configReport",
      "convertRules",
      "explain",
      "isBuiltinName",
      "isProtoPath",
      "itemAt",
      "loadRulesetUncached",
      "migrateConfiguration",
      "nativeRuleset",
      "textCollator",
      "versionsText",
    ])
    const own = ["convertRules", "loadRulesetUncached", "itemAt", "textCollator", "versionsText"]
    expect(internal).toEqual(
      expect.objectContaining(
        pick(
          library,
          Object.keys(internal)
            .filter((name) => !own.includes(name))
            .filter((name) => name in library),
        ),
      ),
    )
    expect(internal.loadRulesetUncached).toBe(config.loadRuleset)
    expect(internal.migrateConfiguration).toBe(config.migrateConfiguration)
    expect(internal.itemAt).toBe(core.itemAt)
    expect(internal.textCollator).toBe(core.textCollator)
    const selected = await internal.nativeRuleset(["ref-resolvable", "operation-summary"])
    expect(Object.values(selected.ruleset.rules).map((rule) => [rule.code, rule.severity])).toEqual([
      ["operation-summary", 0],
      ["ref-resolvable", 0],
    ])
    const converted = await internal.convertRules({ cwd: "/no-such-directory" }).catch((error: unknown) => error)
    expect(converted).toMatchInlineSnapshot(`[AspecLintError: No configuration to convert found in /no-such-directory]`)
  })

  it("expose only the rule API from /rule and the provider contract from /kinds", async () => {
    const rule = await import("../src/rule.ts")
    expect(Object.keys(rule)).toEqual(["defineRule"])
    expect(rule.defineRule).toBe(core.defineRule)
    const entry = await import("../src/kinds.ts")
    expect(Object.keys(entry).sort()).toEqual(["defineKinds", "registerKinds"])
    expect(entry.defineKinds).toBe(kinds.defineKinds)
    expect(entry.registerKinds).toBe(kinds.registerKinds)
  })

  it("expose the converter and its verifier from /convert", async () => {
    const entry = await import("../src/convert.ts")
    expect(Object.keys(entry).sort()).toEqual(["checkMapping", "convert", "toolOfDialect", "verify"])
    const converter = await import("../src/convert/index.ts")
    expect(entry.convert).toBe(converter.convert)
    expect(entry.checkMapping).toBe(converter.checkMapping)
    expect(entry.toolOfDialect).toBe(converter.toolOfDialect)
    expect(entry.verify).toBe(converter.verify)
  })
})
