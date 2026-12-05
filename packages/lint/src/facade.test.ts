// The entries of `@aspec/lint` re-export the linter's private workspace packages: each entry's members are those of
// the package it stands for (or the curated subset of `/compat`), so the build bundles one copy of each.

import * as compat from "@aspec/lint-compat"
import * as core from "@aspec/lint-core"
import * as kinds from "@aspec/lint-kinds"
import * as library from "@aspec/lint-library"
import * as embedding from "@aspec/lint-library/embed"
import * as reporters from "@aspec/lint-reporters"
import * as redocly from "@aspec/lint-reporters/redocly"
import * as cli from "@aspec/lint-cli"
import { describe, expect, it } from "vite-plus/test"

describe("@aspec/lint entries", () => {
  it("re-export the library, the embedding API, the reporters and the command group", async () => {
    expect(await import("./index.ts")).toEqual(expect.objectContaining({ ...library }))
    expect(Object.keys(await import("./index.ts")).sort()).toEqual(Object.keys(library).sort())
    expect(Object.keys(await import("./embed.ts")).sort()).toEqual(Object.keys(embedding).sort())
    expect(Object.keys(await import("./reporters.ts")).sort()).toEqual(Object.keys(reporters).sort())
    expect(Object.keys(await import("./reporters-redocly.ts")).sort()).toEqual(Object.keys(redocly).sort())
    expect(Object.keys(await import("./cli.ts")).sort()).toEqual(Object.keys(cli).sort())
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
