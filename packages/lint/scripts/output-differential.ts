// Output differential (chapter 16 §16.8.2): a baseline build of the command line against the build of a stage, on the
// whole corpus with the six presets and `aspec:recommended` on protobuf modules, JSON and SARIF, `--workers 1` and
// `auto`. Each cell is one fresh process per build linting every unit; stdout, stderr and the exit status must be
// byte-identical.
//
// Usage: node scripts/output-differential.ts <baseline cli> <stage cli> [--keep <dir>]
//   a cli is the built entry of `aspec` (`packages/cli/dist/aspec.mjs`), run as `node <cli> lint …`.
// ASPEC_LINT_CORPUS: the corpus (default ../speclint-poc/corpus/cache next to the monorepo); ASPEC_LINT_PROTO: the
// protobuf units (default the speclint-poc fixtures, the bench's trivial module and googleapis without compute).

import { spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { GOOGLEAPIS_CORPUS } from "../test/support/siblings.ts"

const ROOT = resolve(import.meta.dirname, "..")
const GH = resolve(ROOT, "../../..")
const CORPUS = process.env["ASPEC_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const PROTO = (
  process.env["ASPEC_LINT_PROTO"] ??
  [
    join(GH, "speclint-poc/fixtures/proto/orders/orders.proto"),
    join(GH, "speclint-poc/fixtures/proto/shop/shop.proto"),
    join(ROOT, "bench/lib/config/trivial-proto/buf.yaml"),
    join(GOOGLEAPIS_CORPUS, "googleapis-nocompute/buf.yaml"),
  ].join(",")
).split(",")

const [baselineArg, stageArg, ...flags] = process.argv.slice(2)
if (baselineArg === undefined || stageArg === undefined) {
  console.error("usage: node scripts/output-differential.ts <baseline cli> <stage cli> [--keep <dir>]")
  process.exit(2)
}
// the commands run in a work directory of their own
const baseline = resolve(baselineArg)
const stage = resolve(stageArg)
const keepIndex = flags.indexOf("--keep")
const KEEP = keepIndex < 0 ? undefined : flags[keepIndex + 1]
const WORK = mkdtempSync(join(tmpdir(), "aspec-lint-differential-"))

const configFile = (name: string, text: string): string => {
  const path = join(WORK, name)
  mkdirSync(join(path, ".."), { recursive: true })
  writeFileSync(path, text)
  return path
}

/** A preset: its ruleset and the units it lints. */
interface Preset {
  readonly name: string
  readonly ruleset: string
  readonly units: readonly string[]
}

const documents = (): string[] => [
  ...readdirSync(CORPUS)
    .filter((name) => /\.(?:ya?ml|json)$/.test(name))
    .sort()
    .map((name) => join(CORPUS, name)),
  ...readdirSync(join(CORPUS, "multi"))
    .sort()
    .map((name) => join(CORPUS, "multi", name, "openapi.json")),
]

const DOCUMENTS = documents()
const PRESETS: readonly Preset[] = [
  { name: "spectral", ruleset: join(ROOT, "bench/lib/config/spectral-all.yaml"), units: DOCUMENTS },
  {
    name: "redocly-recommended",
    ruleset: configFile("redocly-recommended/redocly.yaml", "extends: [recommended]\n"),
    units: DOCUMENTS,
  },
  { name: "redocly-all", ruleset: configFile("redocly-all/redocly.yaml", "extends: [all]\n"), units: DOCUMENTS },
  {
    name: "vacuum-owasp",
    ruleset: configFile("vacuum-owasp.yaml", "extends: [[vacuum:owasp, all]]\n"),
    units: DOCUMENTS,
  },
  { name: "recommended", ruleset: "aspec:recommended", units: DOCUMENTS },
  { name: "all", ruleset: "aspec:all", units: DOCUMENTS },
  { name: "protobuf", ruleset: "aspec:recommended", units: PROTO },
]

interface Run {
  readonly stdout: string
  readonly stderr: string
  readonly status: number | null
}

const execute = (cli: string, args: readonly string[]): Promise<Run> =>
  new Promise((done, fail) => {
    const child = spawn(process.execPath, [cli, "lint", ...args], { cwd: WORK, env: { ...process.env } })
    let stdout = ""
    let stderr = ""
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk))
    child.on("error", fail)
    child.on("close", (status) => done({ stdout, stderr, status }))
  })

const cellArgs = (preset: Preset, ruleset: string, format: string, workers: string): string[] => [
  ...preset.units,
  "-r",
  ruleset,
  "-f",
  format,
  "--workers",
  workers,
  "--no-cache",
]

let different = 0
for (const preset of PRESETS)
  for (const format of ["json", "sarif"])
    for (const workers of ["1", "auto"]) {
      const expected = await execute(baseline, cellArgs(preset, preset.ruleset, format, workers))
      const after = await execute(stage, cellArgs(preset, preset.ruleset, format, workers))
      const same = {
        stdout: expected.stdout === after.stdout,
        stderr: expected.stderr === after.stderr,
        status: expected.status === after.status,
      }
      const cell = `${preset.name} ${format} --workers ${workers}`
      const ok = same.stdout && same.stderr && same.status
      if (!ok) different++
      console.log(
        `${ok ? "identical" : "DIFFERENT"}  ${cell}: ${String(preset.units.length)} units, ${String(after.stdout.length)} bytes, exit ${String(after.status)}${ok ? "" : ` (stdout ${String(same.stdout)}, stderr ${String(same.stderr)}, status ${String(same.status)})`}`,
      )
      if (KEEP !== undefined) {
        const dir = join(KEEP, `${preset.name}-${format}-${workers}`)
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, "baseline.out"), expected.stdout)
        writeFileSync(join(dir, "stage.out"), after.stdout)
        writeFileSync(join(dir, "baseline.err"), expected.stderr)
        writeFileSync(join(dir, "stage.err"), after.stderr)
      }
    }
console.log(different === 0 ? "output differential: every cell identical" : `${String(different)} cells differ`)
process.exit(different === 0 ? 0 : 1)
