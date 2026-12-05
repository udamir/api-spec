// The native Arazzo rules under the Redocly profile against Redocly CLI 2.87.0 (`scripts/convert/redocly-arazzo-corpus.ts`):
// the Arazzo documents of the test corpus (`FAST_LINT_TEST_CORPUS`) and hand-written documents, every Arazzo rule of
// Redocly at `error`; problems identical (rule, severity, message, pointer, `reportOnKey`).

import { existsSync, readFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { asProblem, compileWritten, difference, lintDocuments, type Problem } from "./native-meta.ts"

interface Recorded {
  readonly name: string
  readonly problems: readonly Problem[]
}

const FIXTURES = join(import.meta.dirname, "fixtures/native-arazzo")
const CORPUS =
  process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(import.meta.dirname, "../../../../../fast-linter-test-corpus")
const recorded = JSON.parse(readFileSync(join(FIXTURES, "redocly-corpus.json"), "utf8")) as {
  corpus: Recorded[]
  crafted: Recorded[]
}

const RULES = [
  ...new Set([...recorded.corpus, ...recorded.crafted].flatMap((item) => item.problems.map((p) => p.ruleId))),
]

/** The rules Redocly ran (the recorder's list), every one at `error`. */
const ALL = [
  "struct",
  "criteria-unique",
  "no-criteria-xpath",
  "no-duplicated-enum-values",
  "no-enum-type-mismatch",
  "no-mixed-number-range-constraints",
  "no-required-schema-properties-undefined",
  "no-schema-type-mismatch",
  "no-step-requestBody-with-workflowId",
  "no-unsafe-markdown",
  "no-x-security-both-scheme-and-scheme-name",
  "no-x-security-scheme-name-without-openapi",
  "outputs-defined",
  "parameters-unique",
  "requestBody-replacements-unique",
  "sourceDescription-name-unique",
  "sourceDescription-type",
  "sourceDescriptions-not-empty",
  "spec-action-mutually-exclusive-fields",
  "spec-action-stepId-defined",
  "spec-action-workflowId-defined",
  "spec-no-invalid-runtime-expressions",
  "spec-outputs-invalid-map-name",
  "spec-querystring-parameters",
  "spec-sourceDescriptions-defined",
  "spec-step-dependsOn-defined",
  "spec-step-mutually-exclusive-fields",
  "spec-step-operationId-resolved",
  "spec-step-parameters-in-required",
  "spec-step-workflowId-defined",
  "step-onFailure-unique",
  "step-onSuccess-unique",
  "stepId-unique",
  "workflow-dependsOn",
  "workflowId-unique",
  "x-security-scheme-name-reference",
  "x-security-scheme-required-values",
]

/** Problems of rules whose difference is explained, by rule. */
const EXPLAINED: Readonly<Record<string, string>> = {
  "spec-querystring-parameters":
    "the catalog's Redocly alias of spec-querystring-parameters has no arazzo1 version yet (catalog data change C9-1)",
}

const compare = async (item: Recorded, text: string): Promise<void> => {
  const ruleset = await compileWritten("redocly", Object.fromEntries(ALL.map((id) => [id, "error"])))
  const name = basename(item.name)
  const results = await lintDocuments({ [name]: text }, name, ruleset)
  const actual = results.map(asProblem).filter((problem) => ALL.includes(problem.ruleId))
  const { missing, extra } = difference(item.problems, actual)
  const unexplained = [...missing, ...extra].filter((problem) => EXPLAINED[problem.ruleId] === undefined)
  expect(unexplained).toEqual([])
}

describe("native Arazzo rules against Redocly", () => {
  it("covers the rules", () => {
    expect(RULES.length).toBeGreaterThanOrEqual(36)
  })

  it.each(recorded.crafted.map((item) => [item.name, item] as const))("%s", async (_name, item) => {
    await compare(item, readFileSync(join(FIXTURES, item.name), "utf8"))
  })

  it.each(recorded.corpus.map((item) => [item.name, item] as const))("%s", async (name, item) => {
    const file = join(CORPUS, name)
    if (!existsSync(file)) return
    await compare(item, readFileSync(file, "utf8"))
  })
})
