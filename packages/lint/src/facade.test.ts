// The entries of `@aspec/lint` re-export a curated part of the linter's private workspace packages (design chapter 16
// §16.4.8): each value is the package's own (the build bundles one copy), and each entry exports exactly its list.

import * as compat from "@aspec/lint-compat"
import * as core from "@aspec/lint-core"
import * as kinds from "@aspec/lint-kinds"
import * as library from "@aspec/lint-library"
import * as embedding from "@aspec/lint-library/embed"
import * as reporters from "@aspec/lint-reporters"
import * as redocly from "@aspec/lint-reporters/redocly"
import * as cli from "@aspec/lint-cli"
import { describe, expect, it } from "vite-plus/test"

const pick = (module: object, names: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(names.map((name) => [name, Reflect.get(module, name)]))

describe("@aspec/lint entries", () => {
  it("re-export the curated library, embedding API, reporters and command group", async () => {
    const index = await import("./index.ts")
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
    const embed = await import("./embed.ts")
    expect(Object.keys(embed).sort()).toEqual(Object.keys(embedding).sort())
    expect(embed).toEqual(expect.objectContaining({ ...embedding }))
    const formats = await import("./reporters.ts")
    expect(Object.keys(formats).sort()).toEqual(["FORMAT_NAMES", "formatResults", "isFormatName"])
    expect(formats).toEqual(expect.objectContaining(pick(reporters, Object.keys(formats))))
    const redoclyFormats = await import("./reporters-redocly.ts")
    expect(Object.keys(redoclyFormats).sort()).toEqual([
      "REDOCLY_FORMAT_NAMES",
      "formatRedocly",
      "isRedoclyFormatName",
      "redoclyTotals",
    ])
    expect(redoclyFormats).toEqual(expect.objectContaining(pick(redocly, Object.keys(redoclyFormats))))
    const command = await import("./cli.ts")
    expect(Object.keys(command).sort()).toEqual(["processIO", "run"])
    expect(command).toEqual(expect.objectContaining(pick(cli, Object.keys(command))))
  })

  it("expose the Spectral facades and the hook from /compat", async () => {
    const entry = await import("./compat.ts")
    expect(entry.spectralCore).toBe(compat.spectralCore)
    expect(entry.installSpectralHooks).toBe(compat.installSpectralHooks)
    expect(Object.keys(entry).every((name) => name in compat)).toBe(true)
  })

  it("expose only the rule API from /rule and the provider contract from /kinds", async () => {
    const rule = await import("./rule.ts")
    expect(Object.keys(rule)).toEqual(["defineRule"])
    expect(rule.defineRule).toBe(core.defineRule)
    const entry = await import("./kinds.ts")
    expect(Object.keys(entry).sort()).toEqual(["defineKinds", "registerKinds"])
    expect(entry.defineKinds).toBe(kinds.defineKinds)
    expect(entry.registerKinds).toBe(kinds.registerKinds)
  })

  it("expose the converter and its verifier from /convert", async () => {
    const entry = await import("./convert.ts")
    expect(Object.keys(entry).sort()).toEqual(["convert", "verify"])
    const converter = await import("@aspec/lint-library/convert")
    expect(entry.convert).toBe(converter.convertAndVerify)
    expect(entry.verify).toBe(converter.verify)
  })
})
