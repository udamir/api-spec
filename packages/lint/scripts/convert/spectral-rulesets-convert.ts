// Converts the rule scenarios of `@stoplight/spectral-rulesets` (Spectral v6.17.1,
// packages/rulesets/src/{oas,asyncapi}/__tests__/*.test.ts: every `testRule(name, [{ name, document, errors, mocks }])`)
// into fast-lint fixtures (design 10 §10.4, `type: "lint"`), and records Spectral 6.17.1's full results for each.
//
// The upstream test files are imported under Node with `testRule` replaced by a recorder (design 10 §10.4,
// "testRule recorder"). Each scenario is then run the way `testRule` runs it: a Spectral instance with the
// `spectral:asyncapi`, `spectral:oas` and `spectral:arazzo` rulesets extended with every rule off and the tested
// rule on; a plain-object document is linted as `JSON.stringify(document)` without a source (Spectral parses such
// a string with its YAML parser); a `Document` instance keeps its parser and its source path; `mocks` are the only
// files on the (memfs) file system and the only URLs served (nock). Upstream asserts that the results with the
// rule's code equal `errors`, each compared with `expect.objectContaining`.
//
// Usage: node scripts/convert/spectral-rulesets-convert.ts
// Reads $FAST_LINT_TEST_CORPUS/spectral, writes packages/rulesets/test/fixtures/spectral-rulesets.

import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { basename, join, relative } from "node:path"
import { pathToFileURL } from "node:url"

import {
  installHooks,
  licenceNotice,
  RECORDER,
  ROOT,
  setRecorder,
  SPECTRAL,
  spectralSource,
  toJson,
} from "./spectral-rulesets-loader.ts"
import type { Result } from "./spectral-rulesets-oracle.ts"
import {
  ANY,
  core,
  firstDifference,
  isDocument,
  parserName,
  parsers,
  plainResult,
  rulesets,
  sandbox,
  VIRTUAL_ROOT,
} from "./spectral-rulesets-oracle.ts"

const OUT = join(ROOT, "packages/rulesets/test/fixtures/spectral-rulesets")
const RULESETS_SRC = join(SPECTRAL, "packages/rulesets/src")
const SUITES = ["oas", "asyncapi"] as const

interface Scenario {
  readonly name: string
  readonly document: unknown
  readonly errors: readonly Record<string, unknown>[]
  readonly mocks?: Readonly<Record<string, unknown>>
}

interface Call {
  readonly rule: string
  readonly scenarios: readonly Scenario[]
}

const calls: Call[] = []

const TESTER = [
  `export default (rule, scenarios) => globalThis.${RECORDER}.push({ rule, scenarios })`,
  'export const createWithRules = () => { throw new Error("createWithRules is not recorded") }',
].join("\n")

/** A path under the rulesets sources, relative and with `/` separators; other strings are kept. */
const fixturePath = (value: string): string =>
  value.startsWith(`${RULESETS_SRC}/`) ? relative(RULESETS_SRC, value).split("\\").join("/") : value

/** Text with the absolute paths of the rulesets sources rewritten under the virtual root. */
const fixtureText = (text: string): string => text.split(RULESETS_SRC).join(VIRTUAL_ROOT)

const bodyText = (body: unknown): string => fixtureText(typeof body === "string" ? body : JSON.stringify(body))

interface Mocks {
  readonly files: Map<string, string>
  readonly remote: Map<string, string>
}

const splitMocks = (mocks: Readonly<Record<string, unknown>> = {}): Mocks => {
  const files = new Map<string, string>()
  const remote = new Map<string, string>()
  for (const [key, body] of Object.entries(mocks)) {
    if (/^https?:\/\//.test(key)) remote.set(key, bodyText(body))
    else files.set(fixturePath(key), bodyText(body))
  }
  return { files, remote }
}

interface Entry {
  readonly name: string
  readonly text: string
  readonly parser: "json" | "yaml"
  readonly sourceless: boolean
}

const entryOf = (document: unknown): Entry =>
  isDocument(document)
    ? {
        name: fixturePath(document.source ?? "document"),
        text: fixtureText(document.input),
        parser: parserName(document.parser),
        sourceless: document.source === null,
      }
    : { name: "document", text: fixtureText(JSON.stringify(document)), parser: "yaml", sourceless: true }

const RULESET_REFERENCES = [
  ["spectral:asyncapi", "off"],
  ["spectral:oas", "off"],
  ["spectral:arazzo", "off"],
]

const runSpectral = async (rule: string, entry: Entry, mocks: Mocks): Promise<readonly Result[]> => {
  const box = sandbox(mocks.files)
  try {
    const spectral = new core.Spectral({ resolver: box.resolver(mocks.remote) })
    spectral.setRuleset({
      extends: [
        [rulesets.asyncapi, "off"],
        [rulesets.oas, "off"],
        [rulesets.arazzo, "off"],
      ],
      rules: { [rule]: true },
    })
    const parser = entry.parser === "json" ? parsers.Json : parsers.Yaml
    const target = entry.sourceless
      ? entry.text
      : new core.Document(entry.text, parser, `${VIRTUAL_ROOT}/${entry.name}`)
    return (await spectral.run(target)).map((r) => plainResult(r, box))
  } finally {
    box.dispose()
  }
}

/** Upstream `errors` as JSON: `expect.any(X)` becomes `{ "$any": "X" }`, sources become fixture paths. */
const expectedErrors = (errors: readonly Record<string, unknown>[]): Record<string, unknown>[] =>
  errors.map((error) =>
    Object.fromEntries(
      Object.entries(error).map(([key, value]) => [
        key,
        typeof value === "string" ? fixtureText(fixturePath(value)) : value,
      ]),
    ),
  )

const divergence = (rule: string, expected: readonly Record<string, unknown>[], results: readonly Result[]) => {
  const actual = results.filter((r) => r.code === rule)
  if (actual.length !== expected.length) {
    return `Spectral 6.17.1 reports ${actual.length} "${rule}" result(s), upstream expects ${expected.length}`
  }
  for (const [index, error] of expected.entries()) {
    const key = firstDifference(error, actual[index])
    if (key !== undefined) return `result ${index}: "${key}" differs from the upstream expectation`
  }
  return undefined
}

const convertScenario = async (file: string, rule: string, scenario: Scenario, index: number) => {
  const src = spectralSource()
  const entry = entryOf(scenario.document)
  const mocks = splitMocks(scenario.mocks)
  const results = await runSpectral(rule, entry, mocks)
  const expected = expectedErrors(scenario.errors)
  const diverges = divergence(rule, expected, results)
  return {
    id: `spectral-rulesets/${relative(RULESETS_SRC, file).split("/")[0]}/${rule}#${index}`,
    source: {
      suite: "spectral",
      repository: src.repository,
      commit: src.commit,
      file: relative(SPECTRAL, file),
      case: scenario.name,
    },
    type: "lint",
    rule,
    ruleset: { extends: RULESET_REFERENCES, rules: { [rule]: true } },
    documents: { [entry.name]: entry.text },
    entry: entry.name,
    parser: entry.parser,
    ...(entry.sourceless ? { sourceless: true } : {}),
    ...(mocks.files.size > 0 ? { files: Object.fromEntries(mocks.files) } : {}),
    ...(mocks.remote.size > 0 ? { remote: Object.fromEntries(mocks.remote) } : {}),
    expect: { match: "exact", filter: { code: rule }, compare: "listed-members", results: expected },
    spectral: { version: "6.17.1", results },
    ...(diverges === undefined ? {} : { divergence: diverges }),
  }
}

type Fixture = Awaited<ReturnType<typeof convertScenario>>

const convertFile = async (file: string): Promise<Fixture[]> => {
  calls.length = 0
  await import(pathToFileURL(file).href)
  const fixtures: Fixture[] = []
  const counters = new Map<string, number>()
  for (const call of calls) {
    for (const scenario of call.scenarios) {
      const index = counters.get(call.rule) ?? 0
      counters.set(call.rule, index + 1)
      fixtures.push(await convertScenario(file, call.rule, scenario, index))
    }
  }
  return fixtures
}

const testFiles = (suite: string): string[] => {
  const dir = join(RULESETS_SRC, suite, "__tests__")
  return readdirSync(dir)
    .filter((f) => f.endsWith(".test.ts"))
    .sort()
    .map((f) => join(dir, f))
}

const divergenceReport = (fixtures: readonly Fixture[]): string => {
  const rows = fixtures
    .filter((f) => f.divergence !== undefined)
    .map((f) => `| ${f.id} | ${f.source.case.replace(/\|/g, "\\|")} | ${String(f.divergence)} |`)
  return [
    "# Divergences between upstream expectations and Spectral 6.17.1",
    "",
    `Generated by \`scripts/convert/spectral-rulesets-convert.ts\`: ${rows.length} of ${fixtures.length} scenarios where the results Spectral 6.17.1 (npm \`@stoplight/spectral-rulesets\` 1.23.1) records for the rule differ from the scenario's \`errors\`.`,
    "",
    "| Fixture | Scenario | Divergence |",
    "|---|---|---|",
    ...rows,
    "",
  ].join("\n")
}

const main = async (): Promise<void> => {
  installHooks({
    shims: { "@stoplight/spectral-test-utils": "export const serveAssets = () => {}" },
    relative: (path) => (path.endsWith(join("__tests__", "__helpers__", "tester")) ? { source: TESTER } : undefined),
  })
  setRecorder(calls)
  Reflect.set(globalThis, "expect", { any: (type: { readonly name: string }) => ({ [ANY]: type.name }) })
  rmSync(OUT, { recursive: true, force: true })
  const all: Fixture[] = []
  for (const suite of SUITES) {
    mkdirSync(join(OUT, suite), { recursive: true })
    for (const file of testFiles(suite)) {
      const fixtures = await convertFile(file)
      all.push(...fixtures)
      writeFileSync(join(OUT, suite, `${basename(file, ".test.ts")}.json`), toJson(fixtures))
    }
  }
  writeFileSync(join(OUT, "DIVERGENCES.md"), divergenceReport(all))
  writeFileSync(
    join(OUT, "LICENSE-NOTICE.md"),
    licenceNotice(
      "Spectral rule scenarios",
      "The fixtures in this folder are converted by `scripts/convert/spectral-rulesets-convert.ts` from the rule scenarios of {source}, `packages/rulesets/src/oas/__tests__` and `packages/rulesets/src/asyncapi/__tests__`. Each fixture keeps the scenario's document, mocks and expected errors, and the results recorded with Spectral 6.17.1.",
    ),
  )
  const diverging = all.filter((f) => f.divergence !== undefined).length
  console.log(`spectral-rulesets: ${all.length} fixtures (${diverging} divergences) written to ${relative(ROOT, OUT)}`)
}

await main()
