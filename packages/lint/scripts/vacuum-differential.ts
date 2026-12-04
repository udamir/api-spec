// vacuum presets end to end (roadmap C12): a vacuum ruleset that extends one of vacuum's built-in sets, linted through
// the fast-lint library and by vacuum 0.43.0 (`fast-lint-bench`), compared by rule, file and pointer (messages are
// fast-lint's own under vacuum's ids, D-54). vacuum's results vary between runs (rules that hit its rule timeout,
// concurrency): it runs `--runs` times with a long timeout and only the results of every run count (the stable
// intersection); results of some runs only are listed as unstable.
//
//   node --conditions=source scripts/vacuum-differential.ts [--runs 3] [--cache <dir>] [preset ...]
//   presets: oas-recommended oas-all owasp asyncapi-all arazzo-all hard-mode (default: all of them)

import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { lint } from "../packages/fast-lint/src/index.ts"

const GH = resolve(import.meta.dirname, "../..")
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(GH, "speclint-poc/corpus/cache")
const ARAZZO = join(GH, "fast-linter-test-corpus/arazzo-examples")
const VACUUM = join(GH, "fast-lint-bench/node_modules/.bin/vacuum")

const PRESETS: Readonly<Record<string, { readonly extends: string; readonly family: "oas" | "aas" | "arazzo" }>> = {
  "oas-recommended": { extends: "[[vacuum:oas, recommended]]", family: "oas" },
  "oas-all": { extends: "[[vacuum:oas, all]]", family: "oas" },
  owasp: { extends: "[[vacuum:owasp, recommended]]", family: "oas" },
  "hard-mode": { extends: "[[vacuum:all, all]]", family: "oas" },
  "asyncapi-all": { extends: "[[vacuum:asyncapi, all]]", family: "aas" },
  "arazzo-all": { extends: "[[vacuum:arazzo, all]]", family: "arazzo" },
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { runs: { type: "string", default: "3" }, cache: { type: "string" } },
})
const RUNS = Number(values.runs)

const listed = (dir: string, test: (name: string) => boolean): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((name) => test(name) && /\.(ya?ml|json)$/.test(name))
        .map((name) => join(dir, name))
    : []

const filesOf = (family: string): string[] => {
  if (family === "arazzo") return listed(ARAZZO, (name) => /arazzo/i.test(name) && !name.includes("node_modules"))
  const top = readdirSync(CORPUS).filter((name) => /\.(ya?ml|json)$/.test(name))
  return top.filter((name) => (family === "aas") === name.startsWith("aas-")).map((name) => join(CORPUS, name))
}

interface Problem {
  readonly rule: string
  readonly file: string
  readonly pointer: string
}

const escape = (segment: string | number): string => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")
const key = (problem: Problem): string => `${problem.rule}\u0000${basename(problem.file)}\u0000${problem.pointer}`

interface VacuumResult {
  readonly code: string
  readonly path?: readonly (string | number)[]
}

/** One vacuum run over a file (cached by preset, run and file name). */
const vacuumRun = (ruleset: string, file: string, cacheFile: string | undefined): Problem[] => {
  if (cacheFile !== undefined && existsSync(cacheFile)) return JSON.parse(readFileSync(cacheFile, "utf8")) as Problem[]
  const run = spawnSync(
    VACUUM,
    ["lint", "-r", ruleset, file, "--format", "json", "-g", "120", "--no-banner", "--no-update-check", "-q"],
    { encoding: "utf8", maxBuffer: 1 << 30 },
  )
  let results: VacuumResult[] = []
  try {
    results = JSON.parse(run.stdout) as VacuumResult[]
  } catch {
    results = []
  }
  const problems = (Array.isArray(results) ? results : []).map((result) => ({
    rule: result.code,
    file,
    pointer: `#/${(result.path ?? []).map(escape).join("/")}`,
  }))
  if (cacheFile !== undefined) writeFileSync(cacheFile, JSON.stringify(problems))
  return problems
}

const fastLint = async (ruleset: string, files: readonly string[]): Promise<Problem[]> => {
  const problems: Problem[] = []
  for (const file of files)
    for (const result of await lint(file, { ruleset }))
      problems.push({
        rule: result.code,
        file: result.source ?? file,
        pointer: `#/${result.path.map(escape).join("/")}`,
      })
  return problems
}

const keys = (problems: readonly Problem[]): Map<string, Problem> => new Map(problems.map((p) => [key(p), p]))

const tally = (problems: readonly Problem[]): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const problem of problems) counts.set(problem.rule, (counts.get(problem.rule) ?? 0) + 1)
  return counts
}

const compare = async (name: string): Promise<void> => {
  const preset = PRESETS[name]
  if (preset === undefined) throw new Error(`unknown preset ${name}`)
  const dir = mkdtempSync(join(tmpdir(), "fl-vacuum-"))
  const ruleset = join(dir, "vacuum.yaml")
  writeFileSync(ruleset, `extends: ${preset.extends}\n`)
  const files = filesOf(preset.family)
  const runs: Map<string, Problem>[] = []
  for (let run = 0; run < RUNS; run++) {
    const cache = values.cache === undefined ? undefined : join(values.cache, name, String(run))
    if (cache !== undefined) mkdirSync(cache, { recursive: true })
    runs.push(keys(files.flatMap((file) => vacuumRun(ruleset, file, cache && join(cache, `${basename(file)}.json`)))))
  }
  const [first = new Map<string, Problem>()] = runs
  const stable = new Map([...first].filter(([id]) => runs.every((run) => run.has(id))))
  const unstable = new Set(runs.flatMap((run) => [...run.keys()]).filter((id) => !stable.has(id)))
  const got = keys(await fastLint(ruleset, files))
  const missing = [...stable.values()].filter((problem) => !got.has(key(problem)))
  const extra = [...got.values()].filter((problem) => !stable.has(key(problem)) && !unstable.has(key(problem)))
  console.log(
    `preset ${name}: documents ${files.length}; vacuum ${stable.size} stable (${unstable.size} unstable), fast-lint ${got.size}, matched ${stable.size - missing.length}, missing ${missing.length}, extra ${extra.length}`,
  )
  const missingByRule = tally(missing)
  const extraByRule = tally(extra)
  const stableByRule = tally([...stable.values()])
  for (const rule of [...new Set([...missingByRule.keys(), ...extraByRule.keys()])].sort())
    console.log(
      `  ${rule}: vacuum ${stableByRule.get(rule) ?? 0}, missing ${missingByRule.get(rule) ?? 0}, extra ${extraByRule.get(rule) ?? 0}`,
    )
  if (process.env["VERBOSE"] !== undefined) {
    for (const problem of missing) console.log(`- ${problem.rule} ${basename(problem.file)}${problem.pointer}`)
    for (const problem of extra) console.log(`+ ${problem.rule} ${basename(problem.file)}${problem.pointer}`)
  }
}

for (const name of positionals.length > 0 ? positionals : Object.keys(PRESETS)) await compare(name)
