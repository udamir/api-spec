import { describe, expect, it } from "vite-plus/test"
import { tooDeepRun, unlessTooDeep } from "./too-deep.ts"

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

  it("lints a document nested deeper than the parser can follow without rejecting", async () => {
    const { lint } = await import("./lint.ts")
    const text = `${"[".repeat(100_000)}${"]".repeat(100_000)}`
    const results = await lint({ text: `{"openapi":"3.0.0","x":${text}}` }, { ruleset: "spectral:oas" })
    expect(results.map((result) => result.code)).toContain("document-too-deep")
  })
})
