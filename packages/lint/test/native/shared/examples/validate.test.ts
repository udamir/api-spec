import { describe, expect, it } from "vite-plus/test"
import type { ExampleParameters } from "@api-spec/jv/examples"
import type { RuleContext } from "../../../../src/core/index.ts"
import { exampleProblems, reportExampleProblems } from "../../../../src/native/shared/examples/index.ts"
import { variant } from "../../support/fixtures.ts"
import { lintWith } from "../../support/lint-with.ts"

const rule = (parameters?: ExampleParameters) =>
  variant({
    id: "example-sample",
    families: ["openapi"],
    rule: {
      kinds: ["oas:MediaType", "oas:Info"],
      visit(node, ctx) {
        const problems = parameters === undefined ? exampleProblems(node, ctx) : exampleProblems(node, ctx, parameters)
        reportExampleProblems(ctx, problems, (problem) => `Example does not match its schema: ${problem.message}`)
      },
    },
  })

const document = (example: string): string =>
  [
    "openapi: 3.1.0",
    "info: { title: t, version: '1' }",
    "paths:",
    "  /a:",
    "    get:",
    "      responses:",
    "        '200':",
    "          description: ok",
    "          content:",
    "            application/json:",
    "              schema:",
    "                type: object",
    "                properties: { kind: { enum: [cat, dog] } }",
    `              example: ${example}`,
    "",
  ].join("\n")

describe("example validation", () => {
  it("validates the examples of a site with the native semantics", async () => {
    expect(await lintWith(rule(), document("{ kind: cat }"))).toEqual([])
    const results = await lintWith(rule(), document("{ kind: cow }"))
    expect(results.map((result) => result.path)).toEqual([
      "paths./a.get.responses.200.content.application/json.example.kind",
    ])
    expect(results[0]?.message).toMatch(/^Example does not match its schema: /)
  })

  it("passes parameters and reports at keys with suggestions", async () => {
    const closed = rule({ closed: true, wording: { extraAtKey: true, suggestions: "allowed" } })
    const results = await lintWith(closed, document("{ kind: cow, extra: 1 }"))
    expect(results.length).toBeGreaterThan(0)
  })

  it("reports each problem at its place, key and suggestions kept", () => {
    const reports: unknown[] = []
    const ctx = { report: (report: unknown) => reports.push(report) } as unknown as RuleContext
    reportExampleProblems(
      ctx,
      [
        { path: ["a"], message: "m", onKey: true, suggest: ["x"], kind: "invalid" },
        { path: ["b"], message: "n", onKey: false, kind: "invalid" },
      ],
      (problem) => `Example: ${problem.message}`,
    )
    expect(reports).toEqual([
      { message: "Example: m", at: ["a"], onKey: true, suggest: ["x"] },
      { message: "Example: n", at: ["b"] },
    ])
  })
})
