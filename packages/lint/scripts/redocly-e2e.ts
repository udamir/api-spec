// `redocly.yaml` end to end per Redocly preset (`test-support/redocly-differential.ts`): the corpus documents, the Box
// and Twilio splits and Redocly's e2e lint documents, linted through the fast-lint library and by Redocly CLI 2.87.0,
// compared by rule, severity, file, pointer and message (distinct problems on both sides). With `--save <dir>`,
// Redocly's problems are kept per preset and reused by later runs.
//
//   node --conditions=source scripts/redocly-e2e.ts [preset ...] [--corpus|--e2e] [--save <dir>]

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  compare,
  CORPUS,
  corpusFiles,
  e2eFiles,
  E2E,
  fastLintProblems,
  PRESETS,
  presetConfig,
  redoclyProblems,
  type Preset,
  type Problem,
} from "../test-support/redocly-differential.ts"
import { explanationOf } from "../test-support/redocly-differential-known.ts"

const args = process.argv.slice(2)
const saveAt = args.indexOf("--save")
const save = saveAt >= 0 ? args[saveAt + 1] : undefined
const presets = args.filter((arg): arg is Preset => (PRESETS as readonly string[]).includes(arg))
const files = [...(args.includes("--e2e") ? [] : corpusFiles()), ...(args.includes("--corpus") ? [] : e2eFiles())]

const short = (file: string): string => file.replace(`${CORPUS}/`, "corpus/").replace(`${E2E}/`, "e2e/")

const oracle = (preset: Preset, config: string): Problem[] => {
  const cached = save === undefined ? undefined : join(save, `${preset}.json`)
  if (cached !== undefined && existsSync(cached)) return JSON.parse(readFileSync(cached, "utf8")) as Problem[]
  const problems = redoclyProblems(config, files)
  if (cached !== undefined) writeFileSync(cached, JSON.stringify(problems))
  return problems
}

for (const preset of presets.length > 0 ? presets : PRESETS) {
  const config = presetConfig(preset)
  const result = compare(oracle(preset, config), await fastLintProblems(config, files))
  const unexplained = [...result.missing, ...result.extra].filter(
    (problem) => explanationOf(preset, problem, result.missing.includes(problem) ? "missing" : "extra") === undefined,
  )
  console.log(
    `preset ${preset}: documents ${files.length}; Redocly ${result.expected} distinct, fast-lint ${result.actual}, matched ${result.expected - result.missing.length}, missing ${result.missing.length}, extra ${result.extra.length}, unexplained ${unexplained.length}`,
  )
  const counts = new Map<string, number>()
  for (const [side, list] of [
    ["missing", result.missing],
    ["extra", result.extra],
  ] as const)
    for (const problem of list) {
      const label = `${problem.rule} ${side}: ${explanationOf(preset, problem, side) ?? "UNEXPLAINED"}`
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
  for (const [label, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${count} ${label}`)
  for (const problem of unexplained)
    console.log(
      `${result.missing.includes(problem) ? "-" : "+"} ${problem.rule} ${problem.severity} ${short(problem.file)}${problem.pointer} ${problem.message}`,
    )
}
