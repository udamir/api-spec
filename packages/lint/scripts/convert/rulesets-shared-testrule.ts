// Converter for rulesets tested with Spectral's `testRule(ruleName, scenarios)` helper (OWASP, APIs You Won't
// Hate): the test files run as they are, with the helper replaced by a recorder. Each scenario becomes a fixture
// whose upstream expectation is the scenario's `errors` (each an `objectContaining` of the results of that rule),
// and whose oracle is the helper's own setup on Spectral 6.17.1: the ruleset extended with "off", the rule
// enabled, the http-and-file resolver, the document passed as `JSON.stringify(document)`.

import { readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { pathToFileURL } from "node:url"

import { expect as vitestExpect } from "vite-plus/test"

import { installHooks } from "./rulesets-shared-hooks.ts"
import { serialize } from "./rulesets-shared-jest.ts"
import {
  CORPUS,
  core,
  errorText,
  normalizeResults,
  prepareDocument,
  require,
  resetFixtureDir,
  writeJson,
} from "./rulesets-shared-oracle.ts"
import type { Source, SpectralResult } from "./rulesets-shared-oracle.ts"

export interface TestRuleSuite {
  readonly source: Source
  /** Package root inside the corpus clone (the Jest root: relative `$ref`s resolve against it). */
  readonly root: string
  /** Ruleset module, relative to `root`. */
  readonly ruleset: string
  /** Test directory and helper module (without extension), relative to `root`. */
  readonly tests: string
  readonly helper: string
  readonly out: string
  /** The converter command, for the licence notice. */
  readonly command: string
}

interface Scenario {
  readonly name: string
  readonly document: unknown
  readonly errors: readonly Record<string, unknown>[]
  readonly mocks?: Record<string, unknown>
}

const pending: { ruleName: string; scenarios: readonly Scenario[] }[] = []

const testRule = (ruleName: string, scenarios: readonly Scenario[]): void => {
  pending.push({ ruleName, scenarios })
}

const loadRuleset = async (file: string): Promise<unknown> => {
  const module = (await import(pathToFileURL(file).href)) as { default: unknown }
  return module.default
}

const check = (results: readonly SpectralResult[], scenario: Scenario, ruleName: string): string | undefined => {
  try {
    vitestExpect(results.filter((r) => r.code === ruleName)).toEqual(
      scenario.errors.map((e) => vitestExpect.objectContaining(e) as unknown),
    )
    return undefined
  } catch (error) {
    return errorText(error, "")
  }
}

interface CaseInput {
  readonly suite: TestRuleSuite
  readonly ruleset: unknown
  readonly file: string
  readonly ruleName: string
  readonly scenario: Scenario
  readonly index: number
}

const convertScenario = async (input: CaseInput): Promise<Record<string, unknown>> => {
  const { suite, ruleName, scenario } = input
  const { Spectral, Document } = core()
  const { httpAndFileResolver } = require("@stoplight/spectral-ref-resolver") as { httpAndFileResolver: unknown }
  const spectral = new Spectral({ resolver: httpAndFileResolver })
  spectral.setRuleset({ extends: [[input.ruleset, "off"]], rules: { [ruleName]: true } })
  const doc = scenario.document instanceof Document ? scenario.document : JSON.stringify(scenario.document)
  const prepared = prepareDocument(doc)
  const results = normalizeResults(await spectral.run(prepared.document), suite.root)
  const divergence = check(results, scenario, ruleName)
  return {
    id: `${suite.source.name}/${ruleName}#${input.index}`,
    source: {
      suite: suite.source.name,
      repository: suite.source.repository,
      commit: suite.source.commit,
      file: input.file,
      case: scenario.name,
    },
    type: "lint",
    ruleset: { extends: [[{ corpus: `${suite.source.name}/${suite.ruleset}` }, "off"]], rules: { [ruleName]: true } },
    documents: { [prepared.entry]: prepared.text },
    entry: prepared.entry,
    anonymous: true,
    cwd: relative(CORPUS, suite.root),
    expect: { match: "exact", filter: { code: ruleName }, fields: "listed", results: serialize(scenario.errors) },
    spectral: { results },
    ...(divergence === undefined ? {} : { divergence }),
  }
}

export const convertTestRuleSuite = async (suite: TestRuleSuite): Promise<void> => {
  process.chdir(suite.root) // the Jest root: anonymous documents resolve relative $refs against it
  installHooks({ shims: { [join(suite.root, suite.helper)]: { format: "module", value: { default: testRule } } } })
  const ruleset = await loadRuleset(join(suite.root, suite.ruleset))
  resetFixtureDir(
    suite.out,
    [suite.source],
    `Converted from the \`testRule\` scenarios of ${suite.source.repository} by \`${suite.command}\`. The ruleset is referenced in the corpus clone, not vendored.`,
  )
  const testsDir = join(suite.root, suite.tests)
  let total = 0
  let divergent = 0
  for (const name of readdirSync(testsDir)
    .filter((f) => f.endsWith(".test.ts"))
    .sort()) {
    pending.length = 0
    await import(pathToFileURL(join(testsDir, name)).href)
    const file = `${suite.tests}/${name}`
    const cases: Record<string, unknown>[] = []
    for (const { ruleName, scenarios } of pending) {
      for (const [index, scenario] of scenarios.entries()) {
        const fixture = await convertScenario({ suite, ruleset, file, ruleName, scenario, index })
        cases.push(fixture)
        if ("divergence" in fixture) divergent++
      }
    }
    total += cases.length
    writeJson(join(suite.out, name.replace(/\.test\.ts$/, ".json")), cases)
  }
  process.stdout.write(`${suite.source.name}: ${total} scenarios, ${divergent} differ from Spectral 6.17.1\n`)
}
