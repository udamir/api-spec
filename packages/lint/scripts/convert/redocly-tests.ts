// The Redocly parity suite's converter: Redocly CLI 2.87.0's rule unit tests (every lint run of
// `packages/core/src/rules/**/__tests__`, `redocly-tests-unit.ts`) and its `redocly lint` e2e cases
// (`tests/e2e/lint`, `tests/e2e/lint-config`, `redocly-tests-e2e.ts`) become self-contained fixtures whose expected
// problems are Redocly CLI's (the oracle, `REDOCLY_TELEMETRY=off`). A unit case is linted in a fresh directory that
// holds only its documents; the CLI's problems are checked against the block's inline snapshot, which is the oracle
// where the CLI cannot read the test's documents (sources at absolute paths such as `/schemes.yaml`).
// `packages/cli/test/lint/redocly-parity.test.ts` runs both through `fast-lint lint --compat redocly`.
//
//   node --conditions=source scripts/convert/redocly-tests.ts [redocly-cli checkout]
//   → packages/cli/test/fixtures/redocly-parity/{unit,e2e}.json

import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { runRedoclyArgs, type Problem } from "./redocly-cli.ts"
import { caseFiles, e2eCases } from "./redocly-tests-e2e.ts"
import {
  placeOf,
  recordFile,
  referencedFiles,
  ruleTestFiles,
  writeDocuments,
  type Recorded,
} from "./redocly-tests-unit.ts"

const ROOT = resolve(import.meta.dirname, "../..")
const CHECKOUT = process.argv[2] ?? resolve(ROOT, "../../../fast-linter-test-corpus/redocly-cli")
const RULES_DIR = join(CHECKOUT, "packages/core/src/rules")
const OUT = join(ROOT, "test/config/fixtures/redocly-parity")

/** The configuration's rule sections (`rules`, `oas3_0Rules`, `async2Rules`, ...) and `extends` (default none). */
const configOf = (config: Record<string, unknown>): Record<string, unknown> => ({
  extends: Array.isArray(config["extends"]) ? config["extends"] : [],
  ...Object.fromEntries(
    Object.entries(config).filter(([key, value]) => /^(rules|\w+Rules)$/.test(key) && typeof value === "object"),
  ),
})

/** A snapshot of problems (pretty-format) as data; undefined when it is not one. */
const snapshotProblems = (snapshot: unknown): unknown[] | undefined => {
  if (typeof snapshot !== "string") return undefined
  try {
    const value: unknown = JSON.parse(snapshot.replace(/,(\s*[\]}])/g, "$1"))
    return Array.isArray(value) && value.every((item) => typeof item === "object" && item !== null && "ruleId" in item)
      ? value
      : undefined
  } catch {
    return undefined
  }
}

interface SnapshotProblem {
  ruleId: string
  severity: string
  message: string
  location: { pointer?: string; reportOnKey?: boolean; source?: string }[]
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
    source: (location?.source ?? "").replace(/^\/+/, ""),
    reportOnKey: location?.reportOnKey === true,
    ...(problem.from === undefined
      ? {}
      : { from: { pointer: problem.from.pointer, source: problem.from.source.replace(/^\/+/, "") } }),
  }
}

const key = (problem: Problem): string =>
  JSON.stringify([problem.ruleId, problem.severity, problem.message, problem.pointer, problem.reportOnKey])

const sameProblems = (a: readonly Problem[], b: readonly Problem[]): boolean =>
  JSON.stringify(a.map(key).sort()) === JSON.stringify(b.map(key).sort())

/** The documents of a recorded case: the entry, the resolver's cache and the files they reference. */
const documentsOf = (item: Recorded): { entry: string; documents: Record<string, string> } => {
  const dir = item.dir ?? ""
  const entry = placeOf(item.document.source, dir)
  const staging = mkdtempSync(join(tmpdir(), "redocly-unit-case-"))
  cpSync(dir, staging, { recursive: true })
  const documents: Record<string, string> = { [entry]: item.document.body }
  for (const extra of item.extra) documents[placeOf(extra.ref, dir)] = extra.document.body
  // references to the tests' documents at absolute paths (`/test.yaml`) point at the case directory instead
  const absolute = [item.document.source, ...item.extra.map((extra) => extra.ref)].filter(
    (source) => source.startsWith("/") && !source.startsWith(`${dir}/`),
  )
  for (const [name, body] of Object.entries(documents))
    documents[name] = absolute.reduce(
      (text, source) =>
        text.replace(
          new RegExp(`(["'])${source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g"),
          `$1./${placeOf(source, dir)}`,
        ),
      body,
    )
  writeDocuments(staging, documents)
  for (const [name, body] of Object.entries(documents))
    Object.assign(documents, referencedFiles(staging, name, body), { [name]: body })
  return { entry, documents }
}

const expectationsOf = (item: Recorded) => {
  const snapshot = snapshotProblems(item.expectations.find((e) => e.kind === "toMatchInlineSnapshot")?.value)
  const empty = item.expectations.some((e) => e.kind === "toEqual" && Array.isArray(e.value) && e.value.length === 0)
  const length = item.expectations.find((e) => e.kind === "toHaveLength")?.value
  const count = snapshot?.length ?? (empty ? 0 : typeof length === "number" ? length : null)
  return { snapshot: snapshot?.map(fromSnapshot), empty, count }
}

const unitCase = (file: string, item: Recorded) => {
  const { entry, documents } = documentsOf(item)
  const config = configOf(item.config)
  const dir = mkdtempSync(join(tmpdir(), "redocly-unit-oracle-"))
  writeDocuments(dir, { ...documents, "redocly.yaml": `${JSON.stringify(config, null, 2)}\n` })
  const run = runRedoclyArgs(dir, [entry, "--config", "redocly.yaml"])
  const { snapshot, empty, count } = expectationsOf(item)
  // the CLI cannot read the tests' documents at absolute paths (`/schemes.yaml`): their snapshots are the oracle
  const useSnapshot =
    (snapshot !== undefined && snapshot.length !== run.problems.length) || (empty && run.problems.length > 0)
  return {
    file,
    name: item.name ?? "?",
    entry,
    documents,
    config,
    expectedCount: count,
    oracle: useSnapshot ? "snapshot" : run.stopped ? "stopped" : "cli",
    ...(snapshot !== undefined && !useSnapshot && !sameProblems(snapshot, run.problems)
      ? { snapshotDiffers: true }
      : {}),
    problems: useSnapshot ? (snapshot ?? []) : run.problems,
  }
}

const unitCases = async () => {
  const cases = []
  const files = ruleTestFiles(RULES_DIR)
  for (const file of files)
    for (const item of await recordFile(RULES_DIR, file)) cases.push({ id: cases.length, ...unitCase(file, item) })
  return { files: files.length, cases }
}

const e2eFixtures = () =>
  e2eCases(join(CHECKOUT, "tests/e2e")).map((item, id) => {
    const files = caseFiles(join(CHECKOUT, "tests/e2e"), item)
    const root = mkdtempSync(join(tmpdir(), "redocly-e2e-oracle-"))
    const dir = join(root, item.dir)
    mkdirSync(dir, { recursive: true })
    writeDocuments(dir, files)
    const args = item.args.filter((arg) => !arg.startsWith("--format"))
    const run = runRedoclyArgs(dir, args)
    return { id, ...item, args, files, status: run.status, stopped: run.stopped, problems: run.problems }
  })

const main = async (): Promise<void> => {
  mkdirSync(OUT, { recursive: true })
  const unit = await unitCases()
  writeFileSync(join(OUT, "unit.json"), `${JSON.stringify({ redocly: "2.87.0", cases: unit.cases }, null, 1)}\n`)
  const disagree = unit.cases.filter((c) => c.snapshotDiffers === true)
  const counts: Record<string, number> = {}
  for (const c of unit.cases) counts[c.oracle] = (counts[c.oracle] ?? 0) + 1
  console.log(`unit: ${unit.cases.length} cases from ${unit.files} files; oracle ${JSON.stringify(counts)}`)
  console.log(`  ${disagree.length} where the CLI and the inline snapshot disagree`)
  const e2e = e2eFixtures()
  writeFileSync(join(OUT, "e2e.json"), `${JSON.stringify({ redocly: "2.87.0", cases: e2e }, null, 1)}\n`)
  console.log(`e2e: ${e2e.length} cases, ${e2e.filter((c) => c.stopped).length} where Redocly stops before linting`)
}

await main()
