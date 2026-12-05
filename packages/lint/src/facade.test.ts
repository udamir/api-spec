// The entries of `@aspec/lint` re-export the linter's private workspace packages: each entry's members are those of
// the package it stands for (or the curated subset of `/compat`), so the build bundles one copy of each.

import * as compat from "@aspec/lint-compat"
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

  it("keep /rule, /kinds and /convert free of run-time members until their APIs land", async () => {
    expect(Object.keys(await import("./rule.ts"))).toEqual([])
    expect(Object.keys(await import("./kinds.ts"))).toEqual([])
    expect(Object.keys(await import("./convert.ts"))).toEqual([])
  })
})
