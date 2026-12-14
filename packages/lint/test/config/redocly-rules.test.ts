// `redoclyRuleset`: Redocly rules compiled from memory, as a `redocly.yaml` with `extends: []` and those rules.

import { describe, expect, it } from "vite-plus/test"
import { redoclyRuleset } from "../../src/config/index.ts"
import { lintDocument } from "../../src/embed.ts"

const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "t", version: "1" },
  servers: [{ url: "https://example.com/" }],
  paths: { "/a/": { get: { responses: { "200": { description: "ok" } } } } },
}

const codes = async (rules: Parameters<typeof redoclyRuleset>[0]): Promise<string[]> => {
  const report = await lintDocument({ data: DOCUMENT, source: "/api/a.json" }, { ruleset: await redoclyRuleset(rules) })
  return report.results.map((result) => `${result.code} ${result.pointer}`).sort()
}

describe("redoclyRuleset", () => {
  it("runs the given rules only, with their Redocly ids and severities", async () => {
    expect(await codes({ "no-path-trailing-slash": "error", "operation-operationId": "warn" })).toEqual([
      "no-path-trailing-slash /paths/~1a~1",
      "operation-operationId /paths/~1a~1/get/operationId",
    ])
    const ruleset = await redoclyRuleset({ "no-server-trailing-slash": "warn" })
    const report = await lintDocument({ data: DOCUMENT, source: "/api/a.json" }, { ruleset })
    expect(report.results.map((result) => [result.code, result.severity])).toEqual([["no-server-trailing-slash", 1]])
  })

  it("runs no rule that is off, and no preset", async () => {
    expect(await codes({ "no-path-trailing-slash": "off" })).toEqual([])
    expect(await codes({})).toEqual([])
  })

  it("compiles a fresh ruleset per call and reads no file", async () => {
    const [a, b] = await Promise.all([redoclyRuleset({ struct: "error" }), redoclyRuleset({ struct: "error" })])
    expect(a).not.toBe(b)
    expect(a.files.every((file) => file.endsWith("redocly.yaml"))).toBe(true)
  })

  it("names an unknown rule in its notes and does not run it, as a redocly.yaml does", async () => {
    const ruleset = await redoclyRuleset({ "no-such-rule": "error" })
    expect(ruleset.notes).toEqual(["unknown Redocly rules (not run): no-such-rule"])
    expect((await redoclyRuleset({ struct: "error" })).notes ?? []).toEqual([])
  })
})
