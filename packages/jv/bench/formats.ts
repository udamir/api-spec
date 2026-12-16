// Format checkers: per string format, the time of one check on realistic valid and invalid values
// (lib/format-samples.ts), jv's checkers (src/formats.ts of the working tree) against those of a baseline jv revision
// and against ajv-formats' "full" mode, one fresh process per format and checker (lib/format-worker.ts). Needs no
// corpus. Writes results/formats.json.
//
//   node formats.ts [--baseline <git revision>]   (default HEAD; BENCH_ROUNDS: rounds, default 11)
//
// The baseline's `packages/jv/src` is extracted with `git archive` into the repository's `temp/jv-bench/`
// (ignored by git).

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { SAMPLES } from "./lib/format-samples.ts"
import { BENCH, environment, roundsOf, runCells, startLoad, versions, writeResult, type Cell } from "./lib/runner.ts"

const TOOLS = ["jv", "baseline", "ajv-formats"] as const

const argument = (name: string): string | undefined => {
  const at = process.argv.indexOf(name)
  return at < 0 ? undefined : process.argv[at + 1]
}

const git = (...args: string[]): string => execFileSync("git", args, { cwd: BENCH, encoding: "utf8" }).trim()

/** The source directory of jv at `revision`, extracted once. */
const baselineSource = (revision: string): { commit: string; src: string } => {
  const commit = git("rev-parse", "--short=12", revision)
  const top = git("rev-parse", "--show-toplevel")
  const root = join(top, "temp", "jv-bench", `baseline-${commit}`)
  const src = join(root, "packages/jv/src")
  if (!existsSync(src)) {
    mkdirSync(root, { recursive: true })
    execFileSync("sh", ["-c", `git -C "${top}" archive ${commit} packages/jv/src | tar -x -C "${root}"`])
  }
  return { commit, src }
}

const baseline = baselineSource(argument("--baseline") ?? "HEAD")
const formats = Object.keys(SAMPLES)
const cells: Cell[] = formats.flatMap((format) =>
  TOOLS.map((tool) => ({ id: `${tool}/${format}`, args: ["lib/format-worker.ts", tool, format, baseline.src] })),
)

const date = new Date()
const loadStart = startLoad()
const rounds = roundsOf(11)
const results = runCells(cells, rounds)
writeResult("formats", {
  bench: "formats",
  environment: environment(date, loadStart),
  versions: versions(),
  config: { rounds, baseline: baseline.commit, tools: TOOLS, formats },
  cells: results,
})
