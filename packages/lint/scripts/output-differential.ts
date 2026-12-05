// Output differential (chapter 16 §16.8.2): a baseline build of the command line against the build of a stage, on the
// whole corpus with the six presets and `aspec:protoapi`, JSON and SARIF, `--workers 1` and `auto`. Each cell is one
// fresh process per build linting every unit; stdout, stderr and the exit status must be byte-identical. With
// `--name-map` the baseline is fast-lint before its move into aspec (stage A0): its preset names are the `fast-lint:*`
// ones, and its output goes through the fixed substitution of the name map before the comparison.
//
// Usage: node scripts/output-differential.ts <baseline cli> <stage cli> [--name-map] [--keep <dir>]
//   a cli is the built entry of `fast-lint` (`packages/cli/dist/main.mjs`) or of `aspec` (`dist/aspec.mjs`): both are
//   run as `node <cli> lint …`.
// FAST_LINT_CORPUS: the corpus (default ../speclint-poc/corpus/cache next to the monorepo); FAST_LINT_PROTO: the
// protobuf units (default the speclint-poc fixtures, the bench's trivial module and googleapis without compute).

import { spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const GH = resolve(ROOT, "../../..")
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const PROTO = (
  process.env["FAST_LINT_PROTO"] ??
  [
    join(GH, "speclint-poc/fixtures/proto/orders/orders.proto"),
    join(GH, "speclint-poc/fixtures/proto/shop/shop.proto"),
    join(ROOT, "bench/config/trivial-proto/buf.yaml"),
    join(GH, "fast-lint-bench/corpus/googleapis-nocompute/buf.yaml"),
  ].join(",")
).split(",")

const [baselineArg, stageArg, ...flags] = process.argv.slice(2)
if (baselineArg === undefined || stageArg === undefined) {
  console.error("usage: node scripts/output-differential.ts <baseline cli> <stage cli> [--name-map] [--keep <dir>]")
  process.exit(2)
}
// the commands run in a work directory of their own
const baseline = resolve(baselineArg)
const stage = resolve(stageArg)
const NAME_MAP = flags.includes("--name-map")
const keepIndex = flags.indexOf("--keep")
const KEEP = keepIndex < 0 ? undefined : flags[keepIndex + 1]
const WORK = mkdtempSync(join(tmpdir(), "aspec-lint-differential-"))

const configFile = (name: string, text: string): string => {
  const path = join(WORK, name)
  mkdirSync(join(path, ".."), { recursive: true })
  writeFileSync(path, text)
  return path
}

/** A preset: its ruleset for the stage, and for a pre-A0 baseline. */
interface Preset {
  readonly name: string
  readonly ruleset: string
  readonly legacy?: string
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
  { name: "spectral", ruleset: join(ROOT, "bench/config/spectral-all.yaml"), units: DOCUMENTS },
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
  { name: "recommended", ruleset: "aspec:recommended", legacy: "fast-lint:recommended", units: DOCUMENTS },
  { name: "all", ruleset: "aspec:all", legacy: "fast-lint:all", units: DOCUMENTS },
  { name: "protoapi", ruleset: "aspec:protoapi", legacy: "fast-lint:protoapi", units: PROTO },
]

/** The fixed substitution of A0's name map, applied to the baseline's output. */
const SUBSTITUTIONS: readonly (readonly [RegExp, string])[] = [
  [/fast-lint:(recommended|all|protoapi|security|ignore)/g, "aspec:$1"],
  [/"name": "fast-lint"/g, '"name": "aspec"'],
  [/\bfast-lint\.yaml\b/g, "aspec-lint.yaml"],
  [/Error running fast-lint!/g, "Error running aspec lint!"],
]

const mapNames = (text: string): string =>
  SUBSTITUTIONS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text)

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
      const before = await execute(
        baseline,
        cellArgs(preset, NAME_MAP ? (preset.legacy ?? preset.ruleset) : preset.ruleset, format, workers),
      )
      const after = await execute(stage, cellArgs(preset, preset.ruleset, format, workers))
      const expected = NAME_MAP
        ? { ...before, stdout: mapNames(before.stdout), stderr: mapNames(before.stderr) }
        : before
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
