// Startup of the `aspec lint` command from `dist` (run `pnpm build` first): wall time of one `aspec lint` of a
// small document, median of RUNS runs after 3 warm-up runs, per native preset and cache mode:
//   miss     compile cache warm, result cache missed (the document changes before every run)
//   hit      compile cache and result cache warm (the document is a result-cache hit)
//   no-cache --no-cache (no compile cache, no result cache)
//
// Usage: node bench/startup.ts [runs]   (ASPEC_LINT_CLI: another build of the command, e.g. a baseline)

import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { writeResults } from "./lib/results.ts"

const RUNS = Number(process.argv[2] ?? 20)
const CLI = resolve(process.env["ASPEC_LINT_CLI"] ?? join(import.meta.dirname, "../../cli/dist/aspec.mjs"))
const dir = mkdtempSync(join(tmpdir(), "aspec-lint-startup-"))

const document = (version: string, run: number): string =>
  [
    `openapi: ${version}`,
    "info:",
    "  title: Small",
    "  version: 1.0.0",
    "paths:",
    "  /a:",
    "    get:",
    "      responses:",
    "        '200':",
    `          description: run ${run}`,
    "",
  ].join("\n")

const PRESETS = ["aspec:recommended", "aspec:all"]

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

const time = (args: readonly string[], before?: (run: number) => void): number => {
  const samples: number[] = []
  for (let run = 0; run < RUNS + 3; run++) {
    before?.(run)
    const start = performance.now()
    const result = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8" })
    const elapsed = performance.now() - start
    if (result.status === 2) throw new Error(`aspec lint failed: ${result.stderr}`)
    if (run >= 3) samples.push(elapsed)
  }
  return median(samples)
}

const rows: { bothWarmMs: number; noCacheMs: number; openapi: string; resultCacheMissedMs: number; ruleset: string }[] =
  []
const row = (name: string, version: string): string => {
  const doc = join(dir, "openapi.yaml")
  writeFileSync(doc, document(version, 0))
  const base = [CLI, "lint", doc, "-r", name, "--cache-dir", join(dir, "cache")]
  const miss = time(base, (run) => writeFileSync(doc, document(version, run + 1)))
  writeFileSync(doc, document(version, 0))
  const hit = time(base)
  const off = time([...base, "--no-cache"])
  rows.push({
    bothWarmMs: Math.round(hit),
    noCacheMs: Math.round(off),
    openapi: version,
    resultCacheMissedMs: Math.round(miss),
    ruleset: name,
  })
  return `| ${name} (OpenAPI ${version}) | ${miss.toFixed(0)} ms | ${hit.toFixed(0)} ms | ${off.toFixed(0)} ms |`
}

try {
  const node = time(["-e", "0"])
  console.log(`node ${process.version}, median of ${RUNS} runs; \`node -e 0\`: ${node.toFixed(0)} ms\n`)
  console.log("| Ruleset | Compile cache warm, result cache missed | Both warm | `--no-cache` |")
  console.log("|---|---|---|---|")
  for (const name of PRESETS) console.log(row(name, "3.0.3"))
  console.log(row("aspec:recommended", "3.1.0"))
  writeResults(
    `startup-caches${process.env["ASPEC_LINT_CLI"] === undefined ? "" : "-other-cli"}`,
    process.argv.slice(2),
    {
      cli: process.env["ASPEC_LINT_CLI"] === undefined ? "packages/cli/dist/aspec.mjs" : "ASPEC_LINT_CLI",
      nodeMs: Math.round(node),
      rows,
      runs: RUNS,
    },
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
