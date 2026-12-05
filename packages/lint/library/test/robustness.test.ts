// No document crashes or hangs a preset (roadmap stage P; `test-support/robustness.ts`): self-referencing schemas
// through every applicator, nesting deeper than any stack, huge arrays, long strings, broken references, and seeded
// mutations of corpus documents, linted with Spectral's rulesets, Redocly's `recommended` and `all`, vacuum's OWASP
// set and the native presets. Every lint resolves, gives no `rule-error`, and takes less than the budget; documents
// nested deeper than the stack allows get `document-too-deep`. FAST_LINT_FULL=1: larger sizes and every JSON document
// of the corpus (FAST_LINT_CORPUS) mutated; by default two of them. Mutations insert 20,000 items, also an enum on a
// schema that may be referenced from hundreds of places: its results are given once per origin, not once per place
// of the resolved tree (`Inventory#placeKey`).

import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vite-plus/test"
import { generateDocuments, mutateCorpus, PRESETS, type Outcome } from "../../../test-support/robustness.ts"

const FULL = process.env["FAST_LINT_FULL"] === "1"
const CORPUS = process.env["FAST_LINT_CORPUS"] ?? join(import.meta.dirname, "../../../../speclint-poc/corpus/cache")
const RUNNER = join(import.meta.dirname, "../../../test-support/robustness.ts")
/** Per document and preset: a hang is anything far beyond what the largest generated document takes. */
const BUDGET_MS = FULL ? 30_000 : 15_000

const work = mkdtempSync(join(tmpdir(), "fast-lint-robustness-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const corpusJson = (): string[] => {
  if (!existsSync(CORPUS)) return []
  const files = readdirSync(CORPUS)
    .filter((name) => name.endsWith(".json"))
    .map((name) => join(CORPUS, name))
    .sort((a, b) => statSync(a).size - statSync(b).size)
  return FULL ? files : files.slice(0, 2)
}

const documents = [
  ...generateDocuments(join(work, "docs", "generated"), {
    depths: FULL ? [300, 1500, 5000] : [300, 3000],
    size: FULL ? 200_000 : 20_000,
  }),
  ...mutateCorpus(join(work, "docs", "mutated"), corpusJson(), { seed: 2026, size: 20_000 }),
]

const lintAll = (preset: string): Outcome[] => {
  const child = spawnSync(process.execPath, ["--conditions=source", RUNNER, preset, ...documents], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
  if (child.status !== 0) throw new Error(`${preset} exited ${String(child.status)}: ${child.stderr}`)
  return child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Outcome)
}

describe("robustness: no document crashes or hangs a preset", () => {
  for (const preset of Object.keys(PRESETS))
    it(preset, { timeout: FULL ? 3_600_000 : 600_000 }, () => {
      const outcomes = lintAll(preset)
      expect(outcomes.map((outcome) => outcome.file)).toEqual(documents)
      const problems = outcomes.flatMap((outcome) => {
        const name = outcome.file.slice(work.length)
        if (outcome.error !== undefined) return [`${name}: rejected: ${outcome.error}`]
        const errors = (outcome.ruleErrors ?? []).map((message) => `${name}: ${message}`)
        return (outcome.ms ?? 0) > BUDGET_MS ? [...errors, `${name}: ${String(outcome.ms)} ms`] : errors
      })
      expect(problems).toEqual([])
      // nesting beyond any stack is reported, not crashed on
      const deepest = outcomes.filter((outcome) => /deep-(properties|example)-3000\.json$/.test(outcome.file))
      for (const outcome of deepest) expect(outcome.codes).toEqual(["document-too-deep"])
    })
})
