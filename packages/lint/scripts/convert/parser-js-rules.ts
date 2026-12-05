// Converts asyncapi/parser-js's ruleset tests (`testRule` scenarios of packages/parser/test/ruleset/rules/**) into
// fast-lint fixtures (design 10 §10.4, `type: "lint"`). Each case keeps parser-js's own expectation under
// `upstream`; when the parser-js rule has an equivalent in `spectral:asyncapi`, the case also records the result
// of Spectral 6.17.1 with `spectral:asyncapi` restricted to the mapped rules as `expect` and flags a `divergence`
// where the two differ. Cases of parser-js-only rules expect the upstream results; the test selects their rule by its
// parser-js id through the catalog (stage C11), and DIVERGENCES.md lists those that differ (`parser-js-divergent.ts`).
//
// Usage: node scripts/convert/parser-js-rules.ts
// Reads $FAST_LINT_TEST_CORPUS/asyncapi-parser-js, writes packages/rulesets/test/fixtures/parser-js.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"

import { readUpstream } from "./parser-js-extract.ts"
import type { UpstreamCase, UpstreamSuite } from "./parser-js-extract.ts"
import { divergence, fixtureRuleset, runSpectral } from "./parser-js-spectral.ts"
import type { RecordedResult } from "./parser-js-spectral.ts"
import { PARSER_JS_ONLY_DIVERGENT } from "../../packages/rulesets/test/parser-js-divergent.ts"
import { MAPPING } from "./parser-js-mapping.ts"
import type { Mapping } from "./parser-js-mapping.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const CORPUS = process.env["FAST_LINT_TEST_CORPUS"] ?? resolve(ROOT, "../fast-linter-test-corpus")
const REPO = join(CORPUS, "asyncapi-parser-js")
const OUT = join(ROOT, "packages/rulesets/test/fixtures/parser-js")
const ENTRY = "/asyncapi.json"
const SUITE = "asyncapi-parser-js"

interface SourceLine {
  readonly repository: string
  readonly commit: string
  readonly licence: string
}

const source = (): SourceLine => {
  const line = readFileSync(join(CORPUS, "SOURCES.tsv"), "utf8")
    .split("\n")
    .find((l) => l.startsWith(`${SUITE}\t`))
  const [, repository = "", ref = "", licence = ""] = (line ?? "").split("\t")
  const commit = /\(([0-9a-f]{40})\)/.exec(ref)?.[1] ?? ref
  return { repository: repository.replace(/\.git$/, ""), commit, licence }
}

interface Fixture {
  readonly id: string
  readonly divergence?: string
  readonly expect: { readonly match: string; readonly error?: string; readonly results: readonly unknown[] }
  readonly [key: string]: unknown
}

interface CaseContext {
  readonly origin: SourceLine
  readonly suite: UpstreamSuite
  readonly mapping: Mapping
}

const mappingOf = (rule: string): Mapping => MAPPING[rule] ?? { spectral: [], equivalence: "none" }

const upstreamResults = (rule: string, errors: UpstreamCase["errors"]): Record<string, unknown>[] =>
  errors.map((error) => ({ code: rule, ...error }))

/** The Spectral side of a mapped case: full results as `expect`, the comparison as `divergence`. */
const spectralSide = async (
  text: string,
  mapping: Mapping,
  upstream: readonly Record<string, unknown>[],
): Promise<Pick<Fixture, "expect" | "divergence">> => {
  const run = await runSpectral(text, ENTRY, mapping.spectral)
  if ("error" in run) {
    return { expect: { match: "error", error: run.error, results: [] }, divergence: `Spectral throws: ${run.error}` }
  }
  const mapped = run.results.filter((result: RecordedResult) => mapping.spectral.includes(String(result.code)))
  const reason = divergence(mapped, upstream)
  return { expect: { match: "exact", results: run.results }, ...(reason === undefined ? {} : { divergence: reason }) }
}

const convertCase = async (context: CaseContext, entry: UpstreamCase, index: number): Promise<Fixture> => {
  const { origin, suite, mapping } = context
  const text = `${JSON.stringify(entry.document, null, 2)}\n`
  const upstream = upstreamResults(suite.rule, entry.errors)
  const mapped = mapping.spectral.length > 0
  const base = {
    id: `parser-js/${suite.rule}#${index}`,
    source: { suite: SUITE, repository: origin.repository, commit: origin.commit, file: suite.file, case: entry.name },
    type: "lint",
    rule: suite.rule,
    spectralRules: mapping.spectral,
    equivalence: mapping.equivalence,
    ...(mapping.note === undefined ? {} : { note: mapping.note }),
    ruleset: mapped ? fixtureRuleset("spectral:asyncapi", mapping.spectral) : fixtureRuleset("parser-js", [suite.rule]),
    documents: { [ENTRY]: text },
    entry: ENTRY,
    upstream: { ruleset: "parser-js", rule: suite.rule, match: "subset", results: upstream },
  }
  if (!mapped) return { ...base, expect: { match: "subset", results: upstream } }
  return { ...base, ...(await spectralSide(text, mapping, upstream)) }
}

const convertSuite = async (origin: SourceLine, suite: UpstreamSuite): Promise<Fixture[]> => {
  const context: CaseContext = { origin, suite, mapping: mappingOf(suite.rule) }
  const fixtures: Fixture[] = []
  for (const [index, entry] of suite.cases.entries()) fixtures.push(await convertCase(context, entry, index))
  return fixtures
}

const outputName = (suite: UpstreamSuite): string => `${basename(suite.file).replace(/\.(spec|test)\.ts$/, "")}.json`

interface Summary {
  readonly total: number
  readonly mapped: number
  readonly parserJsOnly: number
  readonly divergent: readonly Fixture[]
  /** Cases of parser-js-only rules whose fast-lint results differ from the upstream expectation. */
  readonly onlyDivergent: readonly Fixture[]
}

const summarize = (fixtures: readonly Fixture[]): Summary => {
  const mapped = fixtures.filter((fixture) => fixture["equivalence"] !== "none")
  return {
    total: fixtures.length,
    mapped: mapped.length,
    parserJsOnly: fixtures.length - mapped.length,
    divergent: fixtures.filter((fixture) => fixture.divergence !== undefined),
    onlyDivergent: fixtures.filter((fixture) => Object.hasOwn(PARSER_JS_ONLY_DIVERGENT, fixture.id)),
  }
}

const caseName = (fixture: Fixture): string => {
  const origin = fixture["source"] as { case: string }
  return origin.case.replaceAll("|", "\\|")
}

const divergencesMarkdown = (summary: Summary): string => {
  const rows = summary.divergent.map(
    (fixture) => `| ${fixture.id} | ${caseName(fixture)} | ${String(fixture.divergence).replaceAll("|", "\\|")} |`,
  )
  return [
    "# Divergences between parser-js and Spectral 6.17.1",
    "",
    `${summary.total} cases: ${summary.mapped} with a \`spectral:asyncapi\` equivalent, ${summary.parserJsOnly} for parser-js-only rules. ${summary.divergent.length} mapped cases differ: parser-js's expectation (its rule's results, each containing the expected fields, same count and order) does not match Spectral's results of the mapped rules. The fixture records both; \`expect\` is Spectral's result.`,
    "",
    "| Case | Name | Divergence |",
    "|---|---|---|",
    ...rows,
    "",
    "## parser-js-only rules",
    "",
    `The ${summary.parserJsOnly} cases of rules \`spectral:asyncapi\` has no equivalent for enable their rule by its parser-js id, an alias of a catalog rule (no \`parser-js\` ruleset; the \`ruleset\` of these fixtures only names the rule), compile it through the catalog with the parser-js and Spectral implementations and compare with parser-js's own expectation. ${summary.onlyDivergent.length} differ:`,
    "",
    "| Case | Name | Divergence |",
    "|---|---|---|",
    ...summary.onlyDivergent.map(
      (fixture) =>
        `| ${fixture.id} | ${caseName(fixture)} | ${String(PARSER_JS_ONLY_DIVERGENT[fixture.id]).replaceAll("|", "\\|")} |`,
    ),
    "",
  ].join("\n")
}

const notice = (origin: SourceLine): string =>
  [
    "# asyncapi/parser-js ruleset tests",
    "",
    `The fixtures in this folder are converted by \`scripts/convert/parser-js-rules.ts\` from asyncapi/parser-js (${origin.repository}, commit ${origin.commit}), the \`testRule\` scenarios of \`packages/parser/test/ruleset/rules\`. Each fixture keeps its source file and case name. \`upstream\` is parser-js's own expectation (\`match: "subset"\`: the results whose code is the parser-js rule, same count and order, each containing the listed fields). For rules with an equivalent in \`spectral:asyncapi\`, \`ruleset\` extends \`spectral:asyncapi\` (all off) with the mapped rules on and \`expect\` holds the result of Spectral 6.17.1 (\`match: "exact"\`); \`match: "error"\` marks a case on which Spectral throws (\`error\` holds its message); \`divergence\` flags a case whose upstream expectation differs from Spectral's results of the mapped rules. \`rule\` is the parser-js rule, \`spectralRules\` the mapped \`spectral:asyncapi\` rules, \`equivalence\` is \`same\` (same check, other name), \`partial\` (overlapping checks, see \`note\`) or \`none\`. Cases of parser-js-only rules have a \`ruleset\` extending \`parser-js\` (a placeholder: the test selects the rule by its parser-js id through the unified catalog, where it is an alias) and expect the upstream results. Documents are the upstream test documents written as JSON; sources in results are the document keys.`,
    "",
    `Licence: ${origin.licence} (full text: \`LICENSE-APACHE-2.0\` at the repository root). The upstream NOTICE:`,
    "",
    "```text",
    readFileSync(join(REPO, "NOTICE"), "utf8").trim(),
    "```",
    "",
  ].join("\n")

const main = async (): Promise<void> => {
  const origin = source()
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  const all: Fixture[] = []
  for (const suite of readUpstream(REPO)) {
    const fixtures = await convertSuite(origin, suite)
    all.push(...fixtures)
    writeFileSync(join(OUT, outputName(suite)), `${JSON.stringify(fixtures, null, 1)}\n`)
  }
  const summary = summarize(all)
  writeFileSync(join(OUT, "DIVERGENCES.md"), divergencesMarkdown(summary))
  writeFileSync(join(OUT, "LICENSE-NOTICE.md"), notice(origin))
  const { total, mapped, parserJsOnly, divergent } = summary
  process.stdout.write(
    `${total} cases, ${mapped} mapped, ${parserJsOnly} parser-js-only, ${divergent.length} divergent\n`,
  )
}

await main()
