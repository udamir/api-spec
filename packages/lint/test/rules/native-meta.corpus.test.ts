// Corpus differential of the C4a native rules (`native/meta`), per rule:
// - the Redocly profile (every C4a Redocly id at `error`, compiled from the catalog) against Redocly CLI 2.87.0's
//   recorded problems (`scripts/convert/redocly-meta-corpus.ts`): rule, message, pointer, file, `reportOnKey`, `from`;
// - agreement of the native profile with Redocly and with Spectral (fast-lint's Spectral rules, which are Spectral's
//   results, D-39), matched by rule, file and the closest existing node (granularity and scope differ by design).
// A sample runs by default; FAST_LINT_FULL=1 runs every document Redocly was recorded on.

import { existsSync, readFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import type { LintResult, Ruleset } from "../../src/core/index.ts"
import { parseDocument } from "../../src/parse/index.ts"
import { lint } from "../../src/engine/index.ts"
import { bundle } from "../../src/resolve/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { asyncApiRuleset, oasRuleset } from "../../src/rules/index.ts"
import { CORPUS, FULL } from "./corpus.ts"
import { asProblem, compileWritten, difference, problemKey, theCatalog, type Problem } from "./native-meta.ts"

const FIXTURE = join(import.meta.dirname, "fixtures/native-meta/redocly-corpus.json.gz")
const recorded = JSON.parse(gunzipSync(readFileSync(FIXTURE)).toString("utf8")) as {
  rules: string[]
  /** Rules whose Redocly run failed on a document (a JavaScript error in the rule), by document. */
  failures: Record<string, Record<string, string>>
  documents: Record<string, Problem[]>
}

const SAMPLE = [
  "oas-1forge_com.yaml",
  "oas-azure_com_network.yaml",
  "oas-twilio_com_api.json",
  "aas-v2.6.0-social_media_backend_asyncapi.yaml",
  "aas-v3.0.0-streetlights_kafka_asyncapi.yml",
  "aas-v3.0.0-adeo_kafka_request_reply_asyncapi.yml",
  "multi/oas-twilio_com_api/openapi.yaml",
]

const DOCUMENTS = existsSync(CORPUS) ? (FULL ? Object.keys(recorded.documents) : SAMPLE) : []

const relative = (source: string | undefined): string =>
  source === undefined ? "" : source.startsWith(`${CORPUS}/`) ? source.slice(CORPUS.length + 1) : source

const lintFile = async (name: string, ruleset: Ruleset): Promise<LintResult[]> => {
  const path = join(CORPUS, name)
  const bundled = await bundle(parseDocument(await readFile(path, "utf8"), path), {
    readFile: (uri) => readFile(uri, "utf8"),
    parse: (content, uri) => parseDocument(content, uri, { referenced: true }),
  })
  return lint(bundled, ruleset, { referenceDiagnostics: "none" })
}

const problemsOf = (results: readonly LintResult[]): Problem[] =>
  results.map((result) => {
    const problem = asProblem(result)
    const from = problem.from === undefined ? {} : { from: { ...problem.from, source: relative(result.from?.source) } }
    return { ...problem, source: relative(result.source), ...from }
  })

// ---------------------------------------------------------------------------------------------------------------
// Matching across vendors: rule group, file and the closest existing node
// ---------------------------------------------------------------------------------------------------------------

const parsed = new Map<string, unknown>()
const dataOf = (source: string): unknown => {
  if (!parsed.has(source)) {
    const path = join(CORPUS, source)
    parsed.set(source, existsSync(path) ? parseDocument(readFileSync(path, "utf8"), path).data : undefined)
  }
  return parsed.get(source)
}

const decode = (pointer: string): string[] =>
  pointer
    .replace(/^#\/?/, "")
    .split("/")
    .filter((segment) => segment !== "")
    .map((segment) => decodeURIComponent(segment).replaceAll("~1", "/").replaceAll("~0", "~"))

const closest = (source: string, pointer: string): string => {
  let value = dataOf(source)
  const out: string[] = []
  for (const segment of decode(pointer)) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, segment)) break
    out.push(segment)
    value = (value as Record<string, unknown>)[segment]
  }
  return out.join("/")
}

interface Place {
  readonly group: string
  readonly source: string
  readonly pointer: string
}

const placeKey = (item: Place): string => `${item.group}\u0000${item.source}\u0000${closest(item.source, item.pointer)}`

const asGroup = (list: readonly Problem[], rule: string): Place[] =>
  list.map((p) => ({ group: rule, source: p.source, pointer: p.pointer }))

const percent = (value: { matched: number; union: number }): string =>
  value.union === 0 ? "-" : `${((100 * value.matched) / value.union).toFixed(1)} % of ${value.union}`

/** Matched results of two lists by group, file and closest node (multiset), and the size of their union. */
const agreement = (a: readonly Place[], b: readonly Place[]): { matched: number; union: number } => {
  const key = placeKey
  const pool = new Map<string, number>()
  for (const item of b) pool.set(key(item), (pool.get(key(item)) ?? 0) + 1)
  let matched = 0
  for (const item of a) {
    const left = pool.get(key(item)) ?? 0
    if (left > 0) {
      matched++
      pool.set(key(item), left - 1)
    }
  }
  return { matched, union: a.length + b.length - matched }
}

// ---------------------------------------------------------------------------------------------------------------

interface Tally {
  redocly: number
  profile: number
  same: number
  nativeRedocly: { matched: number; union: number }
  nativeSpectral: { matched: number; union: number }
}

const tally = new Map<string, Tally>()
const tallyOf = (rule: string): Tally => {
  let item = tally.get(rule)
  if (item === undefined) {
    item = {
      redocly: 0,
      profile: 0,
      same: 0,
      nativeRedocly: { matched: 0, union: 0 },
      nativeSpectral: { matched: 0, union: 0 },
    }
    tally.set(rule, item)
  }
  return item
}

const add = (into: { matched: number; union: number }, value: { matched: number; union: number }): void => {
  into.matched += value.matched
  into.union += value.union
}

const C4A = [
  "info-contact",
  "info-license",
  "license-url",
  "tag-description",
  "tags-alphabetical",
  "no-duplicated-tag-names",
  "operation-tags",
  "operation-tag-defined",
  "operation-singular-tag",
  "operation-description",
  "operation-summary",
  "parameter-description",
  "no-unsafe-markdown",
  "no-empty-servers",
  "no-server-example.com",
  "no-server-trailing-slash",
  "server-variables",
  "operation-security-defined",
  "operation-security-required",
  "server-security-defined",
]

const isServerList = (problem: Problem): boolean => /^#\/(components\/)?servers\//.test(problem.pointer)

/** The part of Redocly's problems each catalog rule covers (composite Redocly rules split by message and place). */
const REDOCLY_PARTS: Readonly<Record<string, (problem: Problem) => boolean>> = {
  "operation-tags": (p) => p.ruleId === "operation-tag-defined" && p.message === "Operation tags should be defined",
  "operation-tag-defined": (p) => p.ruleId === "operation-tag-defined" && p.message.endsWith("in global tags."),
  "operation-security-required": (p) => p.ruleId === "security-defined" && p.message.startsWith("Every operation"),
  "operation-security-defined": (p) =>
    p.ruleId === "security-scopes-defined" ||
    (p.ruleId === "security-defined" && !p.message.startsWith("Every operation") && !isServerList(p)),
  "server-security-defined": (p) =>
    p.ruleId === "security-defined" && !p.message.startsWith("Every") && isServerList(p),
  "server-variables": (p) =>
    p.ruleId === "no-undefined-server-variable" || p.ruleId === "no-server-variables-empty-enum",
}

interface Vendors {
  readonly redoclyOf: ReadonlyMap<string, string>
  readonly canonicalOfSpectral: ReadonlyMap<string, string>
  readonly spectral: { readonly oas: Ruleset; readonly asyncapi: Ruleset }
}

const vendors = async (): Promise<Vendors> => {
  const catalog = await theCatalog()
  const redoclyOf = new Map<string, string>()
  const canonicalOfSpectral = new Map<string, string>()
  for (const id of C4A)
    for (const alias of catalog.rules.get(id)?.aliases ?? []) {
      if (alias.vendor === "redocly" && !redoclyOf.has(id)) redoclyOf.set(id, alias.id)
      if (alias.vendor === "spectral") canonicalOfSpectral.set(alias.id, id)
    }
  const only = (ruleset: Ruleset): Ruleset => ({
    ...ruleset,
    rules: Object.fromEntries(
      Object.entries(ruleset.rules)
        .filter(([name]) => canonicalOfSpectral.has(name))
        .map(([name, rule]) => [name, { ...rule, enabled: true }]),
    ),
  })
  return { redoclyOf, canonicalOfSpectral, spectral: { oas: only(oasRuleset), asyncapi: only(asyncApiRuleset) } }
}

describe.runIf(DOCUMENTS.length > 0)("C4a native rules on the corpus", async () => {
  const context = await vendors()
  const redoclyRuleset = await compileWritten("redocly", Object.fromEntries(recorded.rules.map((id) => [id, "error"])))
  const nativeRuleset = await compileWritten("native", Object.fromEntries(C4A.map((id) => [id, "warn"])))
  const unexplained: string[] = []
  let repeated = 0

  it.each(DOCUMENTS)("%s", async (name) => {
    const expected = recorded.documents[name] ?? []
    // where Redocly's rule threw, it reported nothing: those rules' results are not compared
    const failed = new Set(Object.keys(recorded.failures[name] ?? {}))
    const actual = problemsOf(await lintFile(name, redoclyRuleset)).filter((problem) => !failed.has(problem.ruleId))
    const { missing, extra, repeats } = difference(expected, actual)
    repeated += repeats
    for (const problem of expected) tallyOf(problem.ruleId).redocly++
    for (const problem of actual) tallyOf(problem.ruleId).profile++
    const missed = new Set(missing.map(problemKey))
    for (const problem of expected) if (!missed.has(problemKey(problem))) tallyOf(problem.ruleId).same++
    unexplained.push(
      ...missing.map((p) => `- ${name} ${problemKey(p)}`),
      ...extra.map((p) => `+ ${name} ${problemKey(p)}`),
    )

    const native = problemsOf(await lintFile(name, nativeRuleset))
    const spectralRuleset = name.includes("aas-") ? context.spectral.asyncapi : context.spectral.oas
    const spectral = problemsOf(await lintFile(name, spectralRuleset))
    for (const id of C4A) {
      const own = native.filter((p) => p.ruleId === id)
      const group = context.redoclyOf.get(id)
      const part = REDOCLY_PARTS[id] ?? ((p: Problem) => p.ruleId === group)
      const redocly = expected.filter(part)
      if (group !== undefined) add(tallyOf(id).nativeRedocly, agreement(asGroup(own, group), asGroup(redocly, group)))
      const fromSpectral = spectral.filter((p) => context.canonicalOfSpectral.get(p.ruleId) === id)
      if ([...context.canonicalOfSpectral.values()].includes(id))
        add(tallyOf(id).nativeSpectral, agreement(asGroup(own, id), asGroup(fromSpectral, id)))
    }
  })

  it("the Redocly profile reproduces Redocly's problems; agreement of the native profile", () => {
    const rows = [...tally.entries()].sort(([a], [b]) => a.localeCompare(b))
    console.log(
      rows
        .map(
          ([rule, t]) =>
            `${rule}: Redocly ${t.redocly}, profile ${t.profile}, identical ${t.same}; native~Redocly ${percent(t.nativeRedocly)}; native~Spectral ${percent(t.nativeSpectral)}`,
        )
        .join("\n"),
      `\nRedocly's repeated problems (one result in fast-lint): ${repeated}`,
    )
    expect(unexplained.slice(0, 40)).toEqual([])
  })
})
