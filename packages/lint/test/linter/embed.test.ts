import { parseYaml } from "../../src/parse/index.ts"
import type { Ruleset } from "../../src/core/index.ts"
import { compileRuleset, redoclyRuleset } from "../../src/config/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { asLoaded } from "../../src/linter/builtin.ts"
import { lintDocument, lintOperation } from "../../src/linter/embed.ts"
import * as embedding from "../../src/linter/embedding.ts"

const TEXT = `openapi: 3.0.3
info:
  title: Pets
  version: "1"
paths:
  /pets:
    get:
      operationId: listPets
      responses:
        "200":
          $ref: "#/components/responses/Pets"
components:
  responses:
    Pets:
      description: ""
`

const parsed = parseYaml(TEXT, "/api/pets.yaml")

const host = {
  data: parsed.data,
  source: "/api/pets.yaml",
  locate: (path: readonly (string | number)[], closest: boolean) => parsed.locate(path, closest),
}

const custom: Ruleset = compileRuleset({
  rules: {
    "no-empty-description": {
      given: "$..description",
      // oxlint-disable-next-line unicorn/no-thenable -- the rule IR's `then`
      then: { function: (value: unknown) => (value === "" ? [{ message: "empty" }] : []) },
    },
  },
}).ruleset

const codes = (report: { readonly results: readonly { code: string; pointer: string }[] }): string[] =>
  report.results.map((r) => `${r.code} ${r.pointer}`).sort()

describe("lintDocument", () => {
  it("lints the host's data with aspec:recommended, by pointer, with a summary per operation", async () => {
    const report = await lintDocument(host)
    expect(report.results.length).toBeGreaterThan(0)
    expect(report.operations.map((op) => op.id)).toEqual(["/paths/~1pets/get"])
    // native rules report a missing member at the member
    const tags = report.byPointer.get("/paths/~1pets/get/tags")?.map((r) => r.code)
    expect(tags).toContain("operation-tags")
    expect(report.summary.entries["/paths/~1pets/get"]?.byRule["operation-tags"]).toBe(1)
    expect(report.summary.outsideResults.some((r) => r.code === "info-contact")).toBe(true)
    expect(report.results.find((r) => r.code === "info-contact")?.range.start.line).toBe(1)
  })

  it("takes a compiled ruleset, a loaded one, a built-in name, entries and options", async () => {
    const compiled = await lintDocument(host, {
      ruleset: asLoaded(custom),
      entries: { responses: ["/components/responses"] },
    })
    expect(compiled.results.map((r) => [r.code, r.pointer])).toEqual([
      ["no-empty-description", "/components/responses/Pets/description"],
    ])
    expect(compiled.summary.entries["responses"]?.total).toBe(1)
    const loaded = await lintDocument({ data: parsed.data }, { ruleset: asLoaded(custom), ignoreUnknownFormat: true })
    expect(loaded.results.every((r) => r.range.start.line === 0 && r.source === undefined)).toBe(true)
    const builtin = await lintDocument(host, { ruleset: "spectral:asyncapi", signal: new AbortController().signal })
    expect(builtin.results.map((r) => r.code)).toEqual(["unrecognized-format"])
  })

  it("refuses ruleset files and an aborted run", async () => {
    await expect(lintDocument(host, { ruleset: "./.spectral.yaml" })).rejects.toThrow("Embedding reads no ruleset file")
    const controller = new AbortController()
    controller.abort()
    await expect(lintDocument(host, { signal: controller.signal })).rejects.toMatchObject({ code: "aborted" })
  })

  it("under a Redocly configuration, drops what Redocly's walk does not visit (D-108)", async () => {
    const ruleset = await redoclyRuleset({ struct: "error", "security-defined": "error", "operation-summary": "error" })
    const data = {
      openapi: "3.1.0",
      info: { title: "t", version: "1" },
      paths: { "/a": { get: null, put: { summary: "s", responses: { "200": { description: "ok" } } } } },
    }
    expect(codes(await lintDocument({ data, source: "/api/a.json" }, { ruleset }))).toEqual([
      "security-defined /paths/~1a/put",
      "struct /paths/~1a/get",
    ])
    // without a source no place can be named: every result is kept
    const all = ["security-defined /paths/~1a/get", "security-defined /paths/~1a/put", "struct /paths/~1a/get"]
    expect(codes(await lintDocument({ data }, { ruleset }))).toEqual(all)
    expect(codes(await lintDocument({ data, source: null }, { ruleset }))).toEqual(all)
  })

  it("is the embedding entry's API", () => {
    expect(embedding.lintDocument).toBe(lintDocument)
    expect(Object.keys(embedding).sort()).toEqual([
      "countResults",
      "lintDocument",
      "lintOperation",
      "operationEntries",
      "operationMap",
      "referencedPointers",
      "resultsUnder",
      "summarize",
    ])
  })
})

describe("lintOperation", () => {
  it("lints the whole document and keeps the results under the operation and what it references", async () => {
    const report = await lintOperation(host, "/paths/~1pets/get", { ruleset: asLoaded(custom) })
    expect(report.pointers).toEqual(["/paths/~1pets/get", "/components/responses/Pets"])
    expect(report.results.map((r) => r.pointer)).toEqual(["/components/responses/Pets/description"])
    expect(report.counts.total).toBe(1)
    expect([...report.byPointer.keys()]).toEqual(["/components/responses/Pets/description"])
  })

  it("uses the host's results of a full lint without linting", async () => {
    const full = await lintDocument(host)
    const report = await lintOperation(host, "/paths/~1pets/get", { results: full.results, ruleset: "not a ruleset" })
    expect(report.results.length).toBeGreaterThan(0)
    expect(
      report.results.every((r) => r.pointer.startsWith("/paths/~1pets/get") || r.pointer.startsWith("/components")),
    ).toBe(true)
  })
})
