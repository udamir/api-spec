// Redocly's configurable rules on the Arazzo node types and the AsyncAPI binding types (stage C9;
// `scripts/convert/redocly-arazzo-assertions.ts`): each case's `redocly.yaml` loaded by the front end, its documents
// linted, and the `rule/…` results compared with Redocly CLI 2.87.0's problems by rule, severity, message, file,
// pointer and `reportOnKey`.

import { readFileSync } from "node:fs"
import { join, sep } from "node:path"
import type { LintResult } from "../../src/core/index.ts"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { loadRuleset } from "../../src/config/index.ts"
import { FIXTURES, lintText, materialize, removeDirectory } from "./support/fixtures.ts"

interface Problem {
  readonly ruleId: string
  readonly severity: string
  readonly message: string
  readonly pointer: string
  readonly source: string
  readonly reportOnKey: boolean
}

interface Case {
  readonly id: string
  readonly files: Readonly<Record<string, string>>
  readonly documents: readonly string[]
  readonly problems: readonly Problem[]
}

const { cases } = JSON.parse(readFileSync(join(FIXTURES, "redocly-arazzo-assertions/cases.json"), "utf8")) as {
  readonly cases: readonly Case[]
}

const SEVERITIES = ["error", "warn", "info", "hint"]
const escape = (segment: string | number): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")

const asProblem = (result: LintResult, base: string): Problem => ({
  ruleId: result.code,
  severity: SEVERITIES[result.severity] ?? "error",
  message: result.message,
  pointer: `#/${result.path.map(escape).join("/")}`,
  source: (result.source ?? "")
    .slice(base.length + 1)
    .split(sep)
    .join("/"),
  reportOnKey: result.onKey === true,
})

const key = (problem: Problem): string =>
  JSON.stringify([
    problem.ruleId,
    problem.severity,
    problem.message,
    decodeURI(problem.pointer),
    problem.source,
    problem.reportOnKey,
  ])

const directories: string[] = []

afterAll(() => {
  for (const directory of directories) removeDirectory(directory)
})

describe("Redocly's configurable rules on Arazzo and binding types", () => {
  it.each(cases.map((item) => [item.id, item] as const))("%s", async (_id, item) => {
    const base = materialize(item.files)
    directories.push(base)
    const ruleset = await loadRuleset(join(base, "redocly.yaml"))
    const results: Problem[] = []
    for (const document of item.documents) {
      const found = await lintText(ruleset, item.files[document] ?? "", join(base, document))
      results.push(...found.filter((result) => result.code.startsWith("rule/")).map((r) => asProblem(r, base)))
    }
    expect(results.map(key).sort()).toEqual(item.problems.map(key).sort())
  })

  it("covers the types", () => {
    expect(cases.flatMap((item) => item.problems).length).toBe(35)
  })
})
