import { createHash } from "node:crypto"
import { describe, expect, it } from "vite-plus/test"
import { codeClimate } from "../../src/report/code-climate.ts"
import { CWD, MIXED, range, result } from "./cases.ts"

const md5 = (value: unknown): string => createHash("md5").update(JSON.stringify(value)).digest("hex")

interface Issue {
  type: string
  check_name: string
  description: string
  categories: string[]
  severity: string
  fingerprint: string
  location: {
    path: string
    positions: { begin: { line: number; column: number }; end: { line: number; column: number } }
  }
}

describe("code-climate", () => {
  it("writes an issue per result with the fields the issue spec and GitLab require", () => {
    const issues = JSON.parse(codeClimate(MIXED, { cwd: CWD })) as Issue[]
    expect(issues[0]).toEqual({
      type: "issue",
      check_name: "tags",
      description: "Operation must have tags.",
      categories: ["Style"],
      severity: "major",
      fingerprint: md5(["tags", "api/openapi.yaml", "/paths/~1a~0b/get", "Operation must have tags."]),
      location: {
        path: "api/openapi.yaml",
        positions: { begin: { line: 3, column: 5 }, end: { line: 3, column: 10 } },
      },
    })
    expect(issues.map((issue) => [issue.check_name, issue.severity, issue.location.path])).toEqual([
      ["tags", "major", "api/openapi.yaml"],
      ["contact", "minor", "api/openapi.yaml"],
      ["other/schema", "info", "b.json"],
      ["parser", "info", "<input>"],
    ])
  })

  it("keeps fingerprints when lines move and makes repeats unique", () => {
    const one = result("r", "m", 0, { source: "/work/a.yaml", range: range(1, 1) })
    const moved = { ...one, range: range(40, 2) }
    const [first, second] = JSON.parse(codeClimate([one, moved], { cwd: CWD })) as Issue[]
    const [alone] = JSON.parse(codeClimate([moved], { cwd: CWD })) as Issue[]
    expect(first?.fingerprint).toBe(alone?.fingerprint)
    expect(second?.fingerprint).toBe(md5(["r", "a.yaml", "", "m", 1]))
    expect(codeClimate([], {})).toBe("[]\n")
  })
})
