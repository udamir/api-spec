// Per-document result counts of the same-rules tools on the corpus (README.md "Result counts"): fast-lint's
// built command and Spectral 6.17.1 with `extends: [[spectral:oas, all], [spectral:asyncapi, all]]` (one process
// each, JSON reports grouped by `source`), and the speclint prototype (one process per document). Prints the
// documents whose counts differ and, per document, the result codes that differ between fast-lint and Spectral; the
// same in `results/compare.json`.
//
//   node compare.ts   (in this project: pnpm compare)

import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { writeResults } from "./results.ts"

const ROOT = resolve(import.meta.dirname, "..")
const PARENT = resolve(ROOT, "../../..")
const BIN = join(process.env["FAST_LINT_BENCH_TOOLS"] ?? import.meta.dirname, "node_modules/.bin")
const POC = process.env["SPECLINT_POC"] ?? join(PARENT, "speclint-poc")
const CORPUS = join(POC, "corpus/cache")
const RULESET = join(ROOT, "bench/config/spectral-all.yaml")
const STRIPE_SPLIT = join(CORPUS, "multi/oas-stripe_com/openapi.yaml")

interface Result {
  readonly code: string | number
  readonly source?: string
}

const files = [
  ...readdirSync(CORPUS)
    .filter((name) => /\.(json|ya?ml)$/.test(name))
    .map((name) => join(CORPUS, name)),
  ...readdirSync(join(CORPUS, "multi")).map((dir) => {
    const entry = readdirSync(join(CORPUS, "multi", dir)).find((name) => name.startsWith("openapi.")) ?? ""
    return join(CORPUS, "multi", dir, entry)
  }),
]
  .filter((file) => file !== STRIPE_SPLIT)
  .sort()

const run = (cmd: string, args: readonly string[], cwd = ROOT): string =>
  spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 1 << 30 }).stdout

/** Results per entry document: a result in a file of a multi-file split counts for its split. */
const byDocument = (results: readonly Result[]): Map<string, Result[]> => {
  const map = new Map<string, Result[]>()
  for (const result of results) {
    const source = result.source ?? ""
    const entry = files.find((file) => file === source) ?? files.find((file) => source.startsWith(join(file, "..")))
    const key = entry === undefined ? source : relative(CORPUS, entry)
    map.set(key, [...(map.get(key) ?? []), result])
  }
  return map
}

const codes = (results: readonly Result[]): Map<string, number> => {
  const map = new Map<string, number>()
  for (const { code } of results) map.set(String(code), (map.get(String(code)) ?? 0) + 1)
  return map
}

const fastLint = byDocument(
  JSON.parse(
    run("node", [
      join(ROOT, "../cli/dist/aspec.mjs"),
      "lint",
      "-r",
      RULESET,
      "-f",
      "json",
      "-q",
      "--no-cache",
      ...files,
    ]),
  ) as Result[],
)
const spectral = byDocument(
  JSON.parse(run(join(BIN, "spectral"), ["lint", "-r", RULESET, "-f", "json", "-q", ...files])) as Result[],
)
const speclint = new Map(
  files.map((file) => {
    const line =
      run("node", ["--max-old-space-size=8192", join(POC, "poc/p8-one.ts"), "fv", file], POC)
        .trim()
        .split("\n")
        .pop() ?? "{}"
    return [relative(CORPUS, file), (JSON.parse(line) as { results: number }).results] as const
  }),
)

const differing: {
  codes: Record<string, string>
  document: string
  fastLint: number
  speclintPoc: number
  spectral: number
}[] = []
let totals = [0, 0, 0]
for (const file of files) {
  const name = relative(CORPUS, file)
  const f = fastLint.get(name) ?? []
  const s = spectral.get(name) ?? []
  const p = speclint.get(name) ?? Number.NaN
  totals = [(totals[0] ?? 0) + f.length, (totals[1] ?? 0) + s.length, (totals[2] ?? 0) + p]
  if (f.length === s.length && p === s.length) continue
  const fc = codes(f)
  const sc = codes(s)
  const diff = [...new Set([...fc.keys(), ...sc.keys()])]
    .filter((code) => fc.get(code) !== sc.get(code))
    .map((code) => `${code} ${fc.get(code) ?? 0}/${sc.get(code) ?? 0}`)
  differing.push({
    codes: Object.fromEntries(diff.map((entry) => entry.split(" ") as [string, string])),
    document: name,
    fastLint: f.length,
    speclintPoc: p,
    spectral: s.length,
  })
  console.log(
    `${name}: fast-lint ${f.length}, Spectral ${s.length}, speclint-poc ${p}; fast-lint/Spectral: ${diff.join(", ")}`,
  )
}
console.log(
  `documents ${files.length}; totals: fast-lint ${totals[0]}, Spectral ${totals[1]}, speclint-poc ${totals[2]}`,
)
writeResults("compare", [], {
  differing,
  documents: files.length,
  totals: { fastLint: totals[0] ?? 0, speclintPoc: totals[2] ?? 0, spectral: totals[1] ?? 0 },
})
