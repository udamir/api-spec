// Differential test against Spectral 6.17.1 on the multi-file fixtures of this package.

import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { bundle } from "../../src/resolve/index.ts"
import { compareWithSpectral } from "./compare.ts"
import { parseWithSpectral, readText } from "./spectral.ts"

const FIXTURES = join(import.meta.dirname, "fixtures")

describe("parity with Spectral's DocumentInventory (fixtures)", () => {
  it("bundles a split API: hoisted, inlined, nested, aliased and failed references", async () => {
    const result = await compareWithSpectral(join(FIXTURES, "split/openapi.yaml"), "split")
    expect(result.files).toBe(9)
    expect(result.treeEqual, result.difference).toBe(true)
    expect(result.mismatches).toEqual([])
    expect(result.errors.ours).toEqual(result.errors.spectral)
    expect(result.errorLocations).toEqual([])
    expect(result.graph).toEqual({ missing: [], extra: [] })
  })

  it("resolves files that Spectral re-enters only once (documented deviation)", async () => {
    const result = await compareWithSpectral(join(FIXTURES, "cycle/openapi.yaml"), "cycle")
    expect(result.treeEqual).toBe(false)
    expect(result.cutPoints).toBeGreaterThan(0)
    expect(result.mismatches).toEqual([])
    expect(result.graph).toEqual({ missing: [], extra: [] })
  })

  it("reports reference errors with json-ref-resolver's wording", async () => {
    const result = await compareWithSpectral(join(FIXTURES, "errors/openapi.yaml"), "errors")
    expect(result.treeEqual, result.difference).toBe(true)
    expect(result.mismatches).toEqual([])
    expect(result.errors.ours).toEqual(result.errors.spectral)
    expect(result.errors.ours).toHaveLength(6)
    expect(result.errorLocations).toEqual([])
    expect(result.graph).toEqual({ missing: [], extra: [] })
  })
})

describe("determinism", () => {
  it("bundles the same files to the same document, sources and diagnostics", async () => {
    const file = join(FIXTURES, "split/openapi.yaml")
    const run = async () => {
      const unit = await bundle(parseWithSpectral(await readText(file), file), {
        readFile: readText,
        parse: parseWithSpectral,
      })
      return JSON.stringify([unit.document.data, [...unit.sources.keys()], unit.missing, unit.document.diagnostics])
    }
    const first = await run()
    for (let i = 0; i < 5; i++) expect(await run()).toBe(first)
  })
})
