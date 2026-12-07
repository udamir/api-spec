import { describe, expect, it } from "vite-plus/test"
import { tooDeepRun, unlessTooDeep } from "../../src/linter/too-deep.ts"

describe("document-too-deep for inputs that cannot be read", () => {
  it("replaces a run that stopped at the stack limit and keeps any other failure", async () => {
    const run = await unlessTooDeep(Promise.reject(new RangeError("deep")), "api.yaml", { cwd: "/w" })
    expect(run).toEqual({
      results: [
        {
          code: "document-too-deep",
          message: "Document is nested too deeply: reading stopped at the stack limit",
          path: [],
          severity: 0,
          source: "/w/api.yaml",
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
          pointer: "",
        },
      ],
      rules: [],
    })
    await expect(unlessTooDeep(Promise.reject(new TypeError("bug")), "api.yaml", {})).rejects.toThrow("bug")
    const done = { results: [], rules: [] }
    await expect(unlessTooDeep(Promise.resolve(done), "api.yaml", {})).resolves.toBe(done)
    expect(tooDeepRun({ text: "{}" }, {}).results[0]).not.toHaveProperty("source")
  })

  it("lints a document whose alias expands into itself without rejecting", async () => {
    const { lint } = await import("../../src/linter/lint.ts")
    // `*c` names an alias node carrying an anchor, which leads back into its own expansion
    const text = "&a \n!foo: \n  .nan: &a \n    - &c *a\n  Null: \n    - \n      - *a\n    - *c\n2001-12-14: -x\n"
    const results = await lint({ text }, { ruleset: "spectral:oas" })
    expect(results.map((result) => result.message)).toEqual([
      "Document is nested too deeply: reading stopped at the stack limit",
    ])
  })

  it("reports a document nested deeper than MAX_DEPTH without linting it (D-183)", async () => {
    const { lint } = await import("../../src/linter/lint.ts")
    const deep = `${"[".repeat(2_001)}${"]".repeat(2_001)}`
    for (const text of [`openapi: 3.0.0\nx: ${deep}\n`, `{"openapi":"3.0.0","x":${deep}}`]) {
      const results = await lint({ text }, { ruleset: "spectral:oas" })
      expect(results.map((result) => result.message)).toEqual([
        "Document is nested too deeply: 2002 levels, more than 2000",
      ])
    }
  })

  it("reads a deeply nested document through every stage (D-178)", async () => {
    const { lint } = await import("../../src/linter/lint.ts")
    const deep = `${"[".repeat(1_200)}${"]".repeat(1_200)}`
    for (const text of [`openapi: 3.0.0\nx: ${deep}\n`, `{"openapi":"3.0.0","x":${deep}}`]) {
      const results = await lint({ text }, { ruleset: "spectral:oas" })
      expect(results.map((result) => result.code)).not.toContain("document-too-deep")
      expect(results.map((result) => result.code)).toContain("oas3-api-servers")
    }
  })
})
