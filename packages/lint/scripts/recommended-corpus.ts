// `fast-lint:recommended` on the reference corpus against the vendors' recommended presets (roadmap C10, STATUS): per
// preset the results by severity, the documents with errors and the time. Spectral's recommended is fast-lint's
// `spectral:oas` / `spectral:asyncapi` / `spectral:arazzo` presets per document format (their results are Spectral
// 6.17.1's, the parity suites), Redocly's a `redocly.yaml` with `extends: [recommended]` (Redocly CLI 2.87.0's results
// up to the differences listed in STATUS, C5).
//
// Usage: node --conditions=source scripts/recommended-corpus.ts [<corpus directory>]

import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseDocument } from "../packages/adapters/src/index.ts"
import { readFileSync } from "node:fs"
import { createLinter, type Result } from "../packages/fast-lint/src/index.ts"
import { detectFormats, familyOf } from "../packages/model/src/index.ts"

const CORPUS = process.argv[2] ?? join(import.meta.dirname, "../../speclint-poc/corpus/cache")

const documents = (): string[] => {
  const single = readdirSync(CORPUS).filter((name) => /\.(ya?ml|json)$/.test(name))
  const multi = readdirSync(join(CORPUS, "multi")).flatMap((dir) =>
    readdirSync(join(CORPUS, "multi", dir))
      .filter((name) => /^openapi\.(ya?ml|json)$/.test(name))
      .map((name) => `multi/${dir}/${name}`),
  )
  return [...single, ...multi].sort().map((name) => join(CORPUS, name))
}

const SPECTRAL: Record<string, string> = {
  openapi: "spectral:oas",
  asyncapi: "spectral:asyncapi",
  arazzo: "spectral:arazzo",
}

const familyOfFile = (file: string): string =>
  familyOf(detectFormats(parseDocument(readFileSync(file, "utf8"), file).data))

const SEVERITY = ["error", "warn", "info", "hint"]

interface Tally {
  readonly errorsByRule: Map<string, number>
  readonly results: number
  readonly bySeverity: Record<string, number>
  readonly documentsWithErrors: number
  readonly byRule: Map<string, number>
  readonly ms: number
}

const tally = async (files: readonly string[], rulesetOf: (file: string) => string): Promise<Tally> => {
  const bySeverity: Record<string, number> = { error: 0, warn: 0, info: 0, hint: 0 }
  const byRule = new Map<string, number>()
  const errorsByRule = new Map<string, number>()
  let results = 0
  let documentsWithErrors = 0
  const linters = new Map<string, ReturnType<typeof createLinter>>()
  const started = performance.now()
  for (const file of files) {
    const ruleset = rulesetOf(file)
    let linter = linters.get(ruleset)
    if (linter === undefined) {
      linter = createLinter({ ruleset, discover: false, applyIgnoreFiles: false })
      linters.set(ruleset, linter)
    }
    const found: Result[] = (await linter.lint(file)).filter((result) => result.code !== "unrecognized-format")
    results += found.length
    for (const result of found) {
      bySeverity[SEVERITY[result.severity] ?? "hint"] = (bySeverity[SEVERITY[result.severity] ?? "hint"] ?? 0) + 1
      byRule.set(result.code, (byRule.get(result.code) ?? 0) + 1)
      if (result.severity === 0) errorsByRule.set(result.code, (errorsByRule.get(result.code) ?? 0) + 1)
    }
    if (found.some((result) => result.severity === 0)) documentsWithErrors++
  }
  return { errorsByRule, results, bySeverity, documentsWithErrors, byRule, ms: performance.now() - started }
}

const files = documents()
const families = new Map(files.map((file) => [file, familyOfFile(file)]))
const temp = mkdtempSync(join(tmpdir(), "fast-lint-recommended-"))
const redocly = join(temp, "redocly.yaml")
writeFileSync(redocly, "extends:\n  - recommended\n")
try {
  const rows: [string, Tally][] = [
    ["fast-lint:recommended", await tally(files, () => "fast-lint:recommended")],
    ["Spectral recommended", await tally(files, (file) => SPECTRAL[families.get(file) ?? ""] ?? "spectral:oas")],
    ["Redocly recommended", await tally(files, () => redocly)],
  ]
  const counts = [...families.values()].reduce<Record<string, number>>(
    (all, family) => ({ ...all, [family]: (all[family] ?? 0) + 1 }),
    {},
  )
  console.log(`${String(files.length)} documents ${JSON.stringify(counts)}`)
  console.log("| Preset | Results | Errors | Warnings | Info | Hints | Documents with errors | Time (ms) |")
  console.log("|---|---|---|---|---|---|---|---|")
  for (const [name, row] of rows)
    console.log(
      `| ${name} | ${String(row.results)} | ${String(row.bySeverity["error"])} | ${String(row.bySeverity["warn"])} | ${String(row.bySeverity["info"])} | ${String(row.bySeverity["hint"])} | ${String(row.documentsWithErrors)} | ${row.ms.toFixed(0)} |`,
    )
  for (const [name, row] of rows)
    console.log(
      `${name} largest: ${[...row.byRule]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([rule, count]) => `${rule} ${String(count)}`)
        .join(", ")}`,
    )
  for (const [name, row] of rows)
    console.log(
      `${name} errors: ${[...row.errorsByRule]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([rule, count]) => `${rule} ${String(count)}`)
        .join(", ")}`,
    )
} finally {
  rmSync(temp, { recursive: true, force: true })
}
