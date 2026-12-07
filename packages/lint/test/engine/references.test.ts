// Unresolved references per site (design 13 F7): the native context lists every failing `$ref` site, a rule reports
// them at their files, and the run can leave out Spectral's de-duplicated `invalid-ref` diagnostics.

import type { NativeRule } from "../../src/core/index.ts"
import { oas3 } from "../../src/model/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { brief, memoryBundle, memoryDocument, nativeRule, ruleset } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"
import type { LintOptions } from "../../src/engine/types.ts"

const SOURCE = "/api/openapi.json"
const PET = "/api/pet.json"

const data = () => ({
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: {},
  components: {
    schemas: { Pet: { $ref: "pet.json" }, Gone: { $ref: "gone.json" }, Local: { $ref: "#/components/schemas/No" } },
  },
})

const FILES = { [PET]: { type: "object", properties: { gone: { $ref: "gone.json" } } } }

const unresolved = (extra: Partial<NativeRule> = {}): NativeRule =>
  nativeRule("no-unresolved-refs", ["oas:Info"], {
    check: (_node, context) => {
      for (const site of context.unresolvedReferences?.() ?? [])
        context.report({ message: `Can't resolve $ref: ${site.message}`, location: site })
    },
    ...extra,
  })

const run = async (options: LintOptions, source: string | null = SOURCE) =>
  lint(await memoryBundle(memoryDocument(source, data()), FILES), ruleset([unresolved()], { formats: [oas3] }), options)

const ENOENT = "ENOENT: no such file or directory, open '/api/gone.json'"

describe("unresolved references per site", () => {
  it("are reported by a rule at every site, besides Spectral's diagnostics by default", async () => {
    expect(brief(await run({}))).toEqual([
      `no-unresolved-refs 1 components/schemas/Gone Can't resolve $ref: ${ENOENT} @${SOURCE}`,
      `no-unresolved-refs 1 components/schemas/Local Can't resolve $ref: '#/components/schemas/No' does not exist @${SOURCE}`,
      `invalid-ref 0 components/schemas/Gone/$ref ${ENOENT} @${SOURCE}`,
      `invalid-ref 0 components/schemas/Local/$ref '#/components/schemas/No' does not exist @${SOURCE}`,
      `no-unresolved-refs 1 properties/gone Can't resolve $ref: ${ENOENT} @${PET}`,
    ])
  })

  it("replace Spectral's diagnostics when the run leaves them out", async () => {
    expect(brief(await run({ referenceDiagnostics: "none" })).map((line) => line.split(" ")[0])).toEqual([
      "no-unresolved-refs",
      "no-unresolved-refs",
      "no-unresolved-refs",
    ])
  })

  it("replace Spectral's diagnostics when an active rule reports them per site", async () => {
    const perSite = ruleset([unresolved({ reportsUnresolvedReferences: true })], { formats: [oas3] })
    const results = await lint(await memoryBundle(memoryDocument(SOURCE, data()), FILES), perSite)
    expect(results.map((result) => result.code)).toEqual([
      "no-unresolved-refs",
      "no-unresolved-refs",
      "no-unresolved-refs",
    ])
    // a rule that is off does not report them, so Spectral's diagnostics stay
    const off = ruleset([unresolved({ reportsUnresolvedReferences: true, severity: -1 })], { formats: [oas3] })
    const kept = await lint(await memoryBundle(memoryDocument(SOURCE, data()), FILES), off)
    expect(kept.map((result) => result.code)).toEqual(["invalid-ref", "invalid-ref"])
  })

  it("are written in a source-less entry (which reads no file)", async () => {
    const results = await run({ referenceDiagnostics: "none" }, null)
    expect(results.map((result) => [result.path.join("/"), result.source])).toEqual([
      ["components/schemas/Gone", undefined],
      ["components/schemas/Local", undefined],
      ["components/schemas/Pet", undefined],
    ])
  })

  it("leave the `$ref` as written to rules on the bundle only", async () => {
    const seen: unknown[] = []
    const rule = nativeRule("written", ["oas:Info"], {
      needs: "resolved",
      check: (_node, context) => seen.push(context.writtenRef === undefined, context.root === context.document.data),
    })
    await lint(await memoryBundle(memoryDocument(SOURCE, data()), FILES), ruleset([rule], { formats: [oas3] }))
    expect(seen).toEqual([true, false])
  })
})
