// Redocly CLI 2.87.0's end-to-end cases of configurable rules (`tests/e2e/lint*` with a `rule/…` in `redocly.yaml`,
// and the `lintDocument` case of its assertion unit tests; `scripts/convert/redocly-assertion-tests.ts`): each case's
// `redocly.yaml` loaded by the front end, each document Redocly lints bundled and linted, and the `rule/…` results
// compared with Redocly's problems by rule, severity, message, file, pointer and `reportOnKey`. A definition Redocly
// rejects is rejected with Redocly's message.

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
  readonly error: string | null
}

const { cases } = JSON.parse(readFileSync(join(FIXTURES, "redocly-assertions/cases.json"), "utf8")) as {
  readonly cases: readonly Case[]
}

/** Cases aspec lint does not run, with the reason. */
const KNOWN: Readonly<Record<string, string>> = {
  "lint/graphql-configurable-rule-redefine-severity-per-api": "GraphQL is not linted (out of scope for 1.0)",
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

const lintCase = async (item: Case): Promise<Problem[]> => {
  const base = materialize(item.files)
  directories.push(base)
  const ruleset = await loadRuleset(join(base, "redocly.yaml"))
  const results: Problem[] = []
  for (const document of new Set(item.documents)) {
    const source = join(base, document)
    const found = await lintText(ruleset, item.files[document] ?? "", source)
    results.push(...found.filter((result) => result.code.startsWith("rule/")).map((r) => asProblem(r, base)))
  }
  return results
}

describe("Redocly's configurable-rule cases", () => {
  const run = cases.filter((item) => !Object.hasOwn(KNOWN, item.id))

  it.each(run.filter((item) => item.error === null).map((item) => [item.id, item] as const))(
    "%s",
    async (_id, item) => {
      const actual = (await lintCase(item)).map(key).sort()
      expect(actual).toEqual(item.problems.map(key).sort())
    },
  )

  it.each(run.filter((item) => item.error !== null).map((item) => [item.id, item] as const))(
    "%s is rejected",
    async (_id, item) => {
      await expect(lintCase(item)).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof AggregateError && error.errors.some((inner: Error) => inner.message === item.error),
      )
    },
  )

  it("lints a document without a source", async () => {
    const item = cases.find((entry) => entry.id === "crafted/oas3_2")
    if (item === undefined) throw new Error("no crafted/oas3_2")
    const base = materialize(item.files)
    directories.push(base)
    const ruleset = await loadRuleset(join(base, "redocly.yaml"))
    const results = await lintText(ruleset, item.files["openapi.yaml"] ?? "", null)
    expect(
      results
        .filter((result) => result.code.startsWith("rule/"))
        .map((result) => result.code)
        .sort(),
    ).toEqual(["rule/device", "rule/media-types", "rule/query"])
  })

  it("covers Redocly's cases", () => {
    expect(cases.length).toBe(59)
    expect(cases.flatMap((item) => item.problems).length).toBe(192)
    expect(Object.keys(KNOWN).every((id) => cases.some((item) => item.id === id))).toBe(true)
  })
})
