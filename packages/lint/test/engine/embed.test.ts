import { range, type LintResult } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { always, brief, memoryDocument, ruleset, spectralRule, thenClause, truthy } from "./memory.ts"
import { hasRefs, lintDocument, parsedDocument } from "../../src/engine/embed.ts"

const set = ruleset([spectralRule("name", "$.pet", [thenClause(truthy, { field: "name" })])])

describe("lintDocument", () => {
  it("lints data without locations: results carry paths, 0:0 ranges and, without a source, Spectral's unmapped paths", async () => {
    const results = await lintDocument({ data: { pet: { $ref: "#/defs/pet" }, defs: { pet: { name: "" } } } }, set)
    expect(results).toEqual([
      { code: "name", message: "name is not truthy", path: ["pet", "name"], severity: 1, range: range(0, 0, 0, 0) },
    ])
  })

  it("uses the host's locate, diagnostics, key order and directives", async () => {
    const located = memoryDocument("/api/openapi.yaml", { pet: { name: "" } })
    const diagnostic: LintResult = {
      code: "parser",
      message: "Duplicate key: pet",
      path: ["pet"],
      severity: 0,
      range: range(1, 0, 1, 3),
    }
    const results = await lintDocument(
      {
        data: located.data,
        source: located.source,
        locate: (path, closest) => located.locate(path, closest),
        diagnostics: [diagnostic],
        keyOrder: () => undefined,
        directives: [{ path: ["pet", "name"], rules: ["other"], cascade: false }],
      },
      set,
    )
    expect(brief(results)).toEqual([
      "parser 0 pet Duplicate key: pet",
      "name 1 pet/name name is not truthy @/api/openapi.yaml",
    ])
    expect(results[1]?.range).toEqual(range(2, 0, 2, 2))
  })

  it("does not read other files unless the host passes readFile and parse", async () => {
    const data = { pet: { $ref: "pet.json" } }
    const refused = await lintDocument({ data, source: "/api/openapi.json" }, ruleset([]))
    expect(brief(refused)).toEqual([
      "invalid-ref 0 pet/$ref References to other documents are not read: '/api/pet.json' @/api/openapi.json",
    ])
    const read = await lintDocument({ data, source: "/api/openapi.json" }, set, {
      readFile: async () => JSON.stringify({ name: "" }),
      parse: (text, uri) => memoryDocument(uri, JSON.parse(text)),
      root: "/api",
      allowRemote: [],
    })
    expect(brief(read)).toEqual(["name 1 name name is not truthy @/api/pet.json"])
    const unparsed = await lintDocument({ data, source: "/api/openapi.json" }, ruleset([]), {
      readFile: async () => "{}",
    })
    expect(brief(unparsed)).toEqual([expect.stringContaining("No parser for '/api/pet.json'")])
  })

  it("finds references anywhere in the data, looking at shared objects once", () => {
    const shared = { a: 1 }
    expect(hasRefs({ x: shared, y: shared, z: [1, "s", null] })).toBe(false)
    expect(hasRefs([{ deep: { $ref: "#/x" } }])).toBe(true)
    expect(hasRefs("text")).toBe(false)
    const document = parsedDocument({ data: { a: 1 } })
    expect(document.source).toBeNull()
    expect(document.locate([], true)).toBeUndefined()
    expect(document.index.hasRefs).toBe(false)
    expect(document.diagnostics).toEqual([])
  })

  it("passes run options through", async () => {
    const results = await lintDocument({ data: { a: 1 } }, ruleset([spectralRule("r", "$", [thenClause(always)])]), {
      replay: false,
    })
    expect(brief(results)).toEqual(["r 1  at"])
  })
})
