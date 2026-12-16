// Reference errors: one `unresolved-reference` result per `$ref` that does not resolve, at its `$ref` member in the
// file it is written in, with the reason (unreadable, missing, denied, circular, invalid pointer); a rule that reports
// unresolved references per site replaces them.

import type { NativeRule } from "../../src/core/index.ts"
import { oas3 } from "../../src/model/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { brief, memoryBundle, memoryDocument, nativeRule, ruleset } from "./memory.ts"
import { lint } from "../../src/engine/lint.ts"

const SOURCE = "/api/openapi.json"
const PET = "/api/pet.json"

const data = () => ({
  openapi: "3.0.3",
  info: { title: "t", version: "1" },
  paths: {},
  components: {
    schemas: {
      Pet: { $ref: "pet.json" },
      Gone: { $ref: "gone.json" },
      Local: { $ref: "#/components/schemas/No" },
      Loop: { $ref: "#/components/schemas/Loop" },
      Bad: { $ref: "#components" },
    },
  },
})

const FILES = { [PET]: { type: "object", properties: { gone: { $ref: "gone.json" } } } }

const unresolved = (extra: Partial<NativeRule> = {}): NativeRule =>
  nativeRule("no-unresolved-refs", ["oas:Info"], {
    check: (_node, context) => {
      for (const site of context.unresolvedReferences?.() ?? [])
        context.report({ message: `per site: ${site.message}`, location: site })
    },
    ...extra,
  })

const ENOENT = "ENOENT: no such file or directory, open '/api/gone.json'"

describe("reference errors", () => {
  it("say why each reference does not resolve, at its `$ref` in the file it is written in", async () => {
    const results = await lint(
      await memoryBundle(memoryDocument(SOURCE, data()), FILES),
      ruleset([], { formats: [oas3] }),
    )
    expect(brief(results)).toEqual([
      `unresolved-reference 0 components/schemas/Loop/$ref Reference "#/components/schemas/Loop" is circular: it leads back to itself through references only @${SOURCE}`,
      `unresolved-reference 0 components/schemas/Local/$ref Reference "#/components/schemas/No" cannot be resolved: "${SOURCE}" has nothing at "/components/schemas/No" @${SOURCE}`,
      `unresolved-reference 0 components/schemas/Bad/$ref Reference "#components" cannot be resolved: its fragment is not a JSON Pointer @${SOURCE}`,
      `unresolved-reference 0 components/schemas/Gone/$ref Reference "gone.json" cannot be resolved: ${ENOENT} @${SOURCE}`,
      `unresolved-reference 0 properties/gone/$ref Reference "gone.json" cannot be resolved: ${ENOENT} @${PET}`,
    ])
  })

  it("name the policy that refuses a file outside the root or a remote URL", async () => {
    const entry = memoryDocument(SOURCE, { a: { $ref: "../outside.json" }, b: { $ref: "https://example.com/x.json" } })
    const bundled = await bundle(entry, {
      readFile: () => Promise.reject(new Error("not read")),
      parse: (text, uri) => memoryDocument(uri, JSON.parse(text)),
      root: "/api",
    })
    const results = await lint(bundled, ruleset([]))
    expect(results.map((result) => [result.code, result.path.join("/")])).toEqual([
      ["unresolved-reference", "a/$ref"],
      ["unresolved-reference", "b/$ref"],
    ])
    for (const result of results) expect(result.message).toMatch(/^Reference "[^"]+" cannot be resolved: /)
    expect(results.map((result) => result.message)).not.toContain(expect.stringContaining("not read"))
  })

  it("are left to a rule that reports them per site", async () => {
    const perSite = ruleset([unresolved({ reportsUnresolvedReferences: true })], { formats: [oas3] })
    const results = await lint(await memoryBundle(memoryDocument(SOURCE, data()), FILES), perSite)
    expect(results.map((result) => [result.code, result.path.join("/"), result.source])).toEqual([
      ["no-unresolved-refs", "components/schemas/Loop", SOURCE],
      ["no-unresolved-refs", "components/schemas/Local", SOURCE],
      ["no-unresolved-refs", "components/schemas/Bad", SOURCE],
      ["no-unresolved-refs", "components/schemas/Gone", SOURCE],
      ["no-unresolved-refs", "properties/gone", PET],
    ])
    // the order is the results' order: by range, then by message (the messages of the per-site reports)
    // a rule that is off reports nothing, so the reference errors stay
    const off = ruleset([unresolved({ reportsUnresolvedReferences: true, severity: -1 })], { formats: [oas3] })
    const kept = await lint(await memoryBundle(memoryDocument(SOURCE, data()), FILES), off)
    expect(kept.map((result) => result.code)).toEqual(Array(5).fill("unresolved-reference"))
  })

  it("are written in a source-less entry (which reads no file)", async () => {
    const perSite = ruleset([unresolved({ reportsUnresolvedReferences: true })], { formats: [oas3] })
    const results = await lint(await memoryBundle(memoryDocument(null, data())), perSite)
    expect(results.map((result) => [result.path.join("/"), result.source])).toEqual([
      ["components/schemas/Loop", undefined],
      ["components/schemas/Local", undefined],
      ["components/schemas/Bad", undefined],
      ["components/schemas/Gone", undefined],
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
