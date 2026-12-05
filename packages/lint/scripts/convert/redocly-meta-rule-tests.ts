// Converts Redocly CLI 2.87.0's unit tests of the C4a rules (info, docs, tags, servers, security:
// `packages/core/src/rules/**/__tests__`) into fixtures. Each test file runs with stand-ins for Redocly's test helpers
// (`parseYamlToDocument`, `createConfig`, `lintDocument`, `BaseResolver`, `outdent`), which record every linted case:
// its documents (the entry and the documents put in the resolver's cache), its rule configuration and the block's
// expectation (an inline snapshot of problems, `toEqual([])`, `toHaveLength(n)`). Each case is then linted by Redocly
// CLI (the oracle, `REDOCLY_TELEMETRY=off`) with the same rules; the CLI's problems are the fixture's expected results
// and are checked against the recorded snapshot.
//
//   node scripts/convert/redocly-meta-rule-tests.ts [redocly-cli checkout]
//   → packages/rulesets/test/fixtures/native-meta/redocly-rule-tests.json

import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { runRedocly, type Problem } from "./redocly-cli.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const CHECKOUT = process.argv[2] ?? resolve(ROOT, "../fast-linter-test-corpus/redocly-cli")
const RULES_DIR = join(CHECKOUT, "packages/core/src/rules")
const OUT = join(ROOT, "packages/rulesets/test/fixtures/native-meta/redocly-rule-tests.json")

/** The Redocly ids of the C4a catalog rules. */
export const REDOCLY_IDS = [
  "info-contact",
  "info-license",
  "info-license-strict",
  "tag-description",
  "tags-alphabetical",
  "no-duplicated-tag-names",
  "operation-tag-defined",
  "operation-singular-tag",
  "operation-description",
  "operation-summary",
  "parameter-description",
  "no-unsafe-markdown",
  "no-empty-servers",
  "no-server-example.com",
  "no-server-trailing-slash",
  "no-undefined-server-variable",
  "no-server-variables-empty-enum",
  "security-defined",
  "security-scopes-defined",
]

const TEST_FILES = [
  "async2/__tests__/security-defined.test.ts",
  "async3/__tests__/security-defined.test.ts",
  "async3/__tests__/security-scopes-defined.test.ts",
  ...[
    "info-license-strict",
    "info-license",
    "no-duplicated-tag-names",
    "no-unsafe-markdown",
    "operation-singular-tag",
    "operation-tag-defined",
    "security-defined",
    "security-scopes-defined",
    "tag-description",
    "tags-alphabetical",
  ].map((name) => `common/__tests__/${name}.test.ts`),
  ...[
    "no-server-example.com",
    "no-server-trailing-slash",
    "no-server-variables-empty-enum",
    "no-undefined-server-variable",
  ].map((name) => `oas3/__tests__/${name}.test.ts`),
]

// ---------------------------------------------------------------------------------------------------------------
// Stand-ins for Redocly's test helpers
// ---------------------------------------------------------------------------------------------------------------

const STUB = `
export const outdent = (strings, ...values) => {
  let text = strings.reduce((out, s, i) => out + s + (i < values.length ? String(values[i]) : ""), "")
  const lines = text.replace(/^\\n/, "").replace(/\\n[ \\t]*$/, "").split("\\n")
  const indent = Math.min(...lines.filter((l) => l.trim() !== "").map((l) => /^ */.exec(l)[0].length))
  return lines.map((l) => l.slice(indent)).join("\\n")
}
export const parseYamlToDocument = (body, source = "") => ({ body, source: source || "openapi.yaml" })
export const replaceSourceWithRef = (value) => value
export const createConfig = async (config) => config
export class BaseResolver { constructor() { this.cache = new Map() } }
export const lintDocument = async ({ document, config, externalRefResolver }) => {
  const extra = []
  for (const [ref, promise] of externalRefResolver?.cache ?? []) extra.push({ ref, document: await promise })
  const item = { document, config, extra, expectations: [] }
  globalThis.recordedCases.push(item)
  return { recordedCase: item }
}
`

interface Expectation {
  readonly kind: string
  readonly value: unknown
}

interface Recorded {
  readonly document: { readonly body: string; readonly source: string }
  readonly config: Record<string, unknown>
  readonly extra: readonly { readonly ref: string; readonly document: { readonly body: string } }[]
  readonly expectations: Expectation[]
  name?: string
}

interface Harness {
  recordedCases: Recorded[]
  describe: (name: string, fn: () => void) => void
  it: (name: string, fn: () => Promise<void>) => void
  test: (name: string, fn: () => Promise<void>) => void
  expect: (value: unknown) => Record<string, (expected?: unknown) => void>
}

const blocks: { name: string; fn: () => Promise<void> }[] = []
const harness = globalThis as unknown as Harness
harness.recordedCases = []
harness.describe = (_name, fn) => fn()
harness.it = (name, fn) => blocks.push({ name, fn })
harness.test = harness.it
harness.expect = (value) => {
  const item = (value as { recordedCase?: Recorded } | undefined)?.recordedCase
  const record = (kind: string) => (expected?: unknown) => item?.expectations.push({ kind, value: expected })
  const matchers: Record<string, (expected?: unknown) => void> = new Proxy(
    {},
    { get: (_target, kind) => record(String(kind)) },
  )
  return matchers
}

const WORK = mkdtempSync(join(tmpdir(), "redocly-meta-tests-"))
writeFileSync(join(WORK, "stub.mjs"), STUB)

const IMPORTS = /^import [^;]*? from '[^']*';$/gms

const recordFile = async (file: string): Promise<Recorded[]> => {
  const text = readFileSync(join(RULES_DIR, file), "utf8").replace(IMPORTS, (line) =>
    line.replace(/from '[^']*'/, `from ${JSON.stringify(pathToFileURL(join(WORK, "stub.mjs")).href)}`),
  )
  const copy = join(WORK, file.replaceAll("/", "_"))
  writeFileSync(copy, text)
  blocks.length = 0
  await import(pathToFileURL(copy).href)
  const cases: Recorded[] = []
  for (const block of blocks.slice()) {
    const before = harness.recordedCases.length
    try {
      await block.fn()
    } catch {
      // a block whose own assertions need real results (`results[0].message`) still recorded its case
    }
    for (const item of harness.recordedCases.slice(before)) cases.push(Object.assign(item, { name: block.name }))
  }
  return cases
}

// ---------------------------------------------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------------------------------------------

/** The configuration's rule sections (`rules`, `oas3_0Rules`, `async2Rules`, ...). */
const ruleSections = (config: Record<string, unknown>): Record<string, Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(config).filter(([key, value]) => /^(rules|\w+Rules)$/.test(key) && typeof value === "object"),
  ) as Record<string, Record<string, unknown>>

/** A snapshot of problems (pretty-format) as data; undefined when it is not one. */
const snapshotProblems = (snapshot: unknown): unknown[] | undefined => {
  if (typeof snapshot !== "string") return undefined
  try {
    const value: unknown = JSON.parse(snapshot.replace(/,(\s*[\]}])/g, "$1"))
    return Array.isArray(value) ? value : undefined
  } catch {
    return undefined
  }
}

/** A path inside the work directory for a source as the test names it (`foobar.yaml`, `/asyncapi.yaml`). */
const placeOf = (source: string): string => source.replace(/^\/+/, "")

const convert = (file: string, index: number, item: Recorded) => {
  const dir = join(WORK, `case-${index}`)
  const documents: Record<string, string> = { [placeOf(item.document.source)]: item.document.body }
  for (const extra of item.extra) documents[placeOf(extra.ref)] = extra.document.body
  for (const [name, body] of Object.entries(documents)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), body)
  }
  const rules = ruleSections(item.config)
  const entry = placeOf(item.document.source)
  const problems = runRedocly(dir, [entry], `${JSON.stringify({ extends: [], ...rules }, null, 2)}\n`)
  const snapshot = item.expectations.find((e) => e.kind === "toMatchInlineSnapshot")
  const snapshotList = snapshotProblems(snapshot?.value)
  const empty = item.expectations.some((e) => e.kind === "toEqual" && Array.isArray(e.value) && e.value.length === 0)
  const length = item.expectations.find((e) => e.kind === "toHaveLength")?.value
  const expectedCount = snapshotList?.length ?? (empty ? 0 : typeof length === "number" ? length : null)
  const snapshotted = snapshotList?.map(fromSnapshot)
  // the CLI cannot read the tests' documents at absolute paths (`/schemes.yaml`): their snapshots are the oracle
  const useSnapshot =
    (snapshotted !== undefined && snapshotted.length !== problems.length) || (empty && problems.length > 0)
  const differs = snapshotted !== undefined && !useSnapshot && !sameProblems(snapshotted, problems)
  return {
    file,
    name: item.name ?? "?",
    entry,
    documents,
    rules,
    expectedCount,
    oracle: useSnapshot ? "snapshot" : "cli",
    ...(differs ? { snapshotDiffers: true } : {}),
    problems: useSnapshot ? (snapshotted ?? []) : problems,
  }
}

interface SnapshotProblem {
  ruleId: string
  severity: string
  message: string
  location: { pointer: string; reportOnKey: boolean; source: string }[]
  from?: { pointer: string; source: string }
}

const fromSnapshot = (value: unknown): Problem => {
  const problem = value as SnapshotProblem
  const location = problem.location[0]
  return {
    ruleId: problem.ruleId,
    severity: problem.severity,
    message: problem.message,
    pointer: location?.pointer ?? "#/",
    source: placeOf(location?.source ?? ""),
    reportOnKey: location?.reportOnKey === true,
    ...(problem.from === undefined
      ? {}
      : { from: { pointer: problem.from.pointer, source: placeOf(problem.from.source) } }),
  }
}

const key = (problem: Problem): string =>
  JSON.stringify([problem.ruleId, problem.severity, problem.message, problem.pointer, problem.reportOnKey])

const sameProblems = (a: readonly Problem[], b: readonly Problem[]): boolean =>
  JSON.stringify(a.map(key).sort()) === JSON.stringify(b.map(key).sort())

const main = async (): Promise<void> => {
  const cases = []
  let index = 0
  for (const file of TEST_FILES)
    for (const item of await recordFile(file)) {
      const rules = Object.values(ruleSections(item.config)).flatMap((section) => Object.keys(section))
      if (!rules.some((rule) => REDOCLY_IDS.includes(rule))) continue
      cases.push(convert(file, index++, item))
    }
  const disagree = cases.filter(
    (c) => c.snapshotDiffers === true || (c.expectedCount !== null && c.expectedCount !== c.problems.length),
  )
  writeFileSync(OUT, `${JSON.stringify({ redocly: "2.87.0", cases }, null, 1)}\n`)
  const snapshots = cases.filter((c) => c.oracle === "snapshot").length
  console.log(
    `${cases.length} cases from ${TEST_FILES.length} files; ${snapshots} from snapshots; ${disagree.length} disagreeing`,
  )
  for (const c of disagree)
    console.log(`  ${c.file} "${c.name}": expected ${String(c.expectedCount)}, CLI ${c.problems.length}`)
}

await main()
