// Converter for rulesets whose tests are Jest bodies (`it(...)` blocks that lint and assert): every test file
// runs as it is under the Jest runtime of rulesets-shared-jest.ts, with the suite's lint helper replaced by a
// recorder that lints with Spectral 6.17.1. Each lint run of a test becomes a fixture: the document Spectral
// linted, the ruleset reference, Spectral's full results, and the test's assertions with their outcome on
// those results (the upstream expectation). A failing assertion or test is a divergence.

import { readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { pathToFileURL } from "node:url"

import { collectTests, installJestGlobals, runTest } from "./rulesets-shared-jest.ts"
import type { Assertion, TestOutcome } from "./rulesets-shared-jest.ts"
import { CORPUS, resetFixtureDir, writeJson } from "./rulesets-shared-oracle.ts"
import type { Source } from "./rulesets-shared-oracle.ts"

export interface JestSuite {
  readonly source: Source
  /** Package root inside the corpus clone. */
  readonly root: string
  /** Test directories relative to `root`. */
  readonly tests: readonly string[]
  readonly out: string
  readonly note: string
  /** Test files to leave out, with the reason (reported, not converted). */
  readonly exclude?: Readonly<Record<string, string>>
  readonly pattern: RegExp
}

export interface SuiteCounts {
  tests: number
  fixtures: number
  divergent: number
  skipped: Record<string, number>
}

const belongsTo = (assertion: Assertion, run: number, last: boolean): boolean =>
  assertion.actual === null ? last : new RegExp(`^\\$${run}(?![0-9])`).test(assertion.actual)

const failure = (assertions: readonly Assertion[], error: string | undefined): string | undefined => {
  const failed = assertions.find((a) => !a.pass)
  if (failed !== undefined)
    return `assertion ${failed.matcher} on ${failed.actual ?? "?"} fails: ${failed.message ?? ""}`
  return error === undefined ? undefined : `test throws: ${error}`
}

interface FixtureInput {
  readonly suite: JestSuite
  readonly file: string
  readonly stem: string
  readonly outcome: TestOutcome
}

const fixturesOf = ({ suite, file, stem, outcome }: FixtureInput): Record<string, unknown>[] =>
  outcome.runs.map((run, index) => {
    const last = index === outcome.runs.length - 1
    const assertions = outcome.assertions.filter((a) => belongsTo(a, index, last))
    const { run: label, ruleset, documents, entry, spectral, ...rest } = run
    const incomplete = (spectral as { incomplete?: string }).incomplete
    const divergence =
      incomplete === undefined
        ? failure(assertions, last ? outcome.error : undefined)
        : `Spectral not run: ${incomplete}`
    return {
      id: `${suite.source.name}/${stem}/${outcome.name}${outcome.runs.length > 1 ? `#${index}` : ""}`,
      source: {
        suite: suite.source.name,
        repository: suite.source.repository,
        commit: suite.source.commit,
        file,
        case: outcome.name,
      },
      type: "lint",
      ruleset,
      documents,
      entry,
      ...rest,
      cwd: relative(CORPUS, suite.root),
      expect: { match: "assertions", run: label, assertions },
      spectral,
      ...(divergence === undefined ? {} : { divergence }),
    }
  })

const listTests = (suite: JestSuite): string[] =>
  suite.tests.flatMap((dir) =>
    readdirSync(join(suite.root, dir))
      .filter((f) => suite.pattern.test(f))
      .sort()
      .map((f) => `${dir}/${f}`),
  )

const convertFile = async (suite: JestSuite, file: string, counts: SuiteCounts): Promise<Record<string, unknown>[]> => {
  const tests = await collectTests(() => import(pathToFileURL(join(suite.root, file)).href))
  const stem = file.slice(file.lastIndexOf("/") + 1).replace(/\.test\.[jt]s$/, "")
  const cases: Record<string, unknown>[] = []
  for (const test of tests) {
    counts.tests++
    if (test.skipped) {
      counts.skipped["skipped upstream (it.skip)"] = (counts.skipped["skipped upstream (it.skip)"] ?? 0) + 1
      continue
    }
    const outcome = await runTest(test)
    if (outcome.runs.length === 0) {
      const reason = outcome.error === undefined ? "no lint run (unit test)" : `no lint run: ${outcome.error}`
      counts.skipped[reason] = (counts.skipped[reason] ?? 0) + 1
      continue
    }
    const fixtures = fixturesOf({ suite, file, stem, outcome })
    counts.fixtures += fixtures.length
    counts.divergent += fixtures.filter((f) => "divergence" in f).length
    cases.push(...fixtures)
  }
  return cases
}

export const convertJestSuite = async (suite: JestSuite): Promise<SuiteCounts> => {
  process.chdir(suite.root) // the Jest root: anonymous documents resolve relative $refs against it
  installJestGlobals()
  resetFixtureDir(suite.out, [suite.source], suite.note)
  const counts: SuiteCounts = { tests: 0, fixtures: 0, divergent: 0, skipped: {} }
  for (const file of listTests(suite)) {
    const excluded = suite.exclude?.[file]
    if (excluded !== undefined) {
      counts.skipped[excluded] = (counts.skipped[excluded] ?? 0) + 1
      continue
    }
    const cases = await convertFile(suite, file, counts)
    if (cases.length > 0)
      writeJson(join(suite.out, `${file.replace(/\//g, "-").replace(/\.test\.[jt]s$/, "")}.json`), cases)
  }
  process.stdout.write(`${suite.source.name}: ${JSON.stringify(counts)}\n`)
  return counts
}
