// Parse benchmark against Spectral 6.17.1 over the corpus (FAST_LINT_CORPUS): the median of 5 runs after a warm-up,
// with a forced GC before each run when node runs with --expose-gc. Run:
//   node --expose-gc --conditions=source bench/parse.ts
// "ours" includes the first `locate`, which builds the line index lazily (Spectral builds its line map eagerly).

import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { parseYaml } from "../src/parse/yaml.ts"
import { parseJson } from "../src/parse/json.ts"
import { spectralDocument } from "../test/parse/oracle.ts"
import type { ParserName } from "../test/parse/oracle.ts"
import { writeResults } from "./results.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const gc = (globalThis as { gc?: () => void }).gc

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0

const time = (run: () => void, runs: number): number => {
  run()
  const samples: number[] = []
  for (let i = 0; i < runs; i++) {
    gc?.()
    const start = performance.now()
    run()
    samples.push(performance.now() - start)
  }
  return median(samples)
}

const totals = new Map<string, { spectral: number; ours: number; documents: number; megabytes: number }>()
const add = (group: string, spectral: number, ours: number, size: number): void => {
  const entry = totals.get(group) ?? { spectral: 0, ours: 0, documents: 0, megabytes: 0 }
  totals.set(group, {
    spectral: entry.spectral + spectral,
    ours: entry.ours + ours,
    documents: entry.documents + 1,
    megabytes: entry.megabytes + size / 1e6,
  })
}

for (const name of readdirSync(CORPUS)
  .filter((file) => /\.(json|ya?ml)$/.test(file))
  .sort()) {
  const file = join(CORPUS, name)
  const text = readFileSync(file, "utf8")
  const runs = text.length > 3e6 ? 3 : 5
  const cases: [string, ParserName, () => void][] = [
    [
      name.endsWith(".json") ? "JSON, Yaml parser (CLI)" : "YAML, Yaml parser (CLI)",
      "yaml",
      () => parseYaml(text, file).locate([], false),
    ],
  ]
  if (name.endsWith(".json"))
    cases.push(["JSON, Json parser (referenced)", "json", () => parseJson(text, file).locate([], false)])
  for (const [group, parser, ours] of cases) {
    add(
      group,
      time(() => spectralDocument(text, parser, file), runs),
      time(ours, runs),
      text.length,
    )
  }
}

for (const [group, { spectral, ours, documents, megabytes }] of totals) {
  // oxlint-disable-next-line no-console -- benchmark output
  console.log(
    `${group}: ${documents} documents, ${megabytes.toFixed(1)} MB, Spectral ${spectral.toFixed(0)} ms, ours ${ours.toFixed(0)} ms, ${(spectral / ours).toFixed(1)}x`,
  )
}
writeResults("parse", process.argv.slice(2), {
  groups: [...totals].map(([group, { spectral, ours, documents, megabytes }]) => ({
    documents,
    group,
    megabytes: Math.round(megabytes * 10) / 10,
    oursMs: Math.round(ours),
    spectralMs: Math.round(spectral),
  })),
})
