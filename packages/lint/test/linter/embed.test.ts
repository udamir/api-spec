import { parseYaml } from "../../src/parse/index.ts"
import type { Ruleset } from "../../src/core/index.ts"
import { declarativeRule } from "../../src/rules/index.ts"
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

const custom: Ruleset = {
  rules: {
    "no-empty-description": declarativeRule({
      name: "no-empty-description",
      on: "oas:Response",
      // oxlint-disable-next-line unicorn/no-thenable -- declarative rules name their checks `then`
      then: { field: "description", minLength: 1 },
    }),
  },
  formats: [],
  parserOptions: { duplicateKeys: 0 },
  locationOverrides: [],
}

describe("lintDocument", () => {
  it("lints the host's data with aspec:recommended, by pointer, with a summary per operation", async () => {
    const report = await lintDocument(host)
    expect(report.results.length).toBeGreaterThan(0)
    expect(report.operations.map((op) => op.id)).toEqual(["/paths/~1pets/get"])
    // native rules report a missing member at the object that lacks it
    const tags = report.byPointer.get("/paths/~1pets/get")?.map((r) => r.code)
    expect(tags).toContain("operation-tags-present")
    expect(report.summary.entries["/paths/~1pets/get"]?.byRule["operation-tags-present"]).toBe(1)
    expect(report.summary.outsideResults.some((r) => r.code === "info-description")).toBe(true)
    expect(report.results.find((r) => r.code === "info-description")?.range.start.line).toBe(2)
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
    const builtin = await lintDocument(host, { ruleset: "aspec:all", signal: new AbortController().signal })
    expect(builtin.results.length).toBeGreaterThan(0)
    await expect(lintDocument(host, { ruleset: "spectral:asyncapi" })).rejects.toMatchObject({
      code: "ruleset-not-found",
    })
  })

  it("refuses ruleset files and an aborted run", async () => {
    await expect(lintDocument(host, { ruleset: "./.spectral.yaml" })).rejects.toThrow("Embedding reads no ruleset file")
    const controller = new AbortController()
    controller.abort()
    await expect(lintDocument(host, { signal: controller.signal })).rejects.toMatchObject({ code: "aborted" })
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
