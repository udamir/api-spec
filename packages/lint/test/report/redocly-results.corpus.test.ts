// Differential test of the Redocly dialect over Redocly CLI 2.87.0's own problems: Redocly's `json` output on its e2e
// lint fixtures and on corpus documents (`extends: [recommended]`) is turned back into fast-lint results, and every
// format of `formatRedocly`, the stderr lines (`validating`, `validated in`, the totals, "more problems hidden") and
// the colours must equal what `redocly lint` prints, byte for byte. A sample by default, everything with FAST_LINT_FULL=1.

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, relative } from "node:path"

import { describe, expect, it } from "vite-plus/test"

import type { LintResult } from "../../src/core/index.ts"

import {
  formatRedocly,
  lintSummary,
  REDOCLY_FORMAT_NAMES,
  redoclyTotals,
  validatedLine,
  validatingLine,
  type RedoclyFormatName,
  type RedoclyTotals,
} from "../../src/report/redocly/index.ts"
import {
  CORPUS,
  e2eDirectories,
  FULL,
  fromPositions,
  hasRedocly,
  jsonValues,
  redocly,
  resultOf,
  type Run,
} from "./redocly-oracle.ts"

interface Case {
  readonly name: string
  readonly dir: string
  readonly file: string
  readonly config: readonly string[]
}

const configDir = mkdtempSync(join(tmpdir(), "fast-lint-redocly-"))
const RECOMMENDED = join(configDir, "redocly.yaml")
writeFileSync(RECOMMENDED, "extends:\n  - recommended\n")

const CORPUS_SAMPLE = ["oas-1forge_com.yaml", "oas-pandascore_co.yaml", "aas-v2.6.0-social_media_backend_asyncapi.yaml"]
const CORPUS_FULL = [
  ...CORPUS_SAMPLE,
  "oas-azure_com_network.yaml",
  "oas-twilio_com_api.json",
  "oas-klarna_com_payments.yaml",
  "oas-slack_com.yaml",
  "aas-v3.0.0-streetlights_kafka_asyncapi.yml",
]

const cases = (): Case[] => {
  const e2e = e2eDirectories()
  const sample = FULL ? e2e : e2e.filter((_, index) => index % 12 === 0)
  return [
    ...sample.map((dir) => ({ name: `e2e ${basename(dir)}`, dir, file: "openapi.yaml", config: [] })),
    ...(FULL ? CORPUS_FULL : CORPUS_SAMPLE).map((file) => ({
      name: `corpus ${file}`,
      dir: CORPUS,
      file,
      config: ["--config", RECOMMENDED],
    })),
  ]
}

const ALL = ["--max-problems", "100000"]

/** The `apis` entry Redocly linted a case's file with (its `validating` line names it). */
const aliases = new Map<Case, string>()

const lintRun = (test: Case, format: RedoclyFormatName, extra: readonly string[] = ALL, color = false): Run =>
  redocly(test.dir, [test.file, ...test.config, "--format", format, ...extra], color)

/** Redocly's problems as fast-lint results (the `from` positions read from its `codeframe` output). */
const resultsOf = (test: Case): { results: LintResult[]; totals: RedoclyTotals } | undefined => {
  const run = lintRun(test, "json")
  if (!run.stderr.includes("validating ") || run.stderr.includes("Something went wrong")) return undefined
  const alias = /using lint rules for api '([^']*)'/.exec(run.stderr)?.[1]
  if (alias !== undefined) aliases.set(test, alias)
  const [value] = jsonValues(run.stdout)
  const froms = fromPositions(lintRun(test, "codeframe").stdout)
  const results = (value?.problems ?? []).map((problem, index) => resultOf(problem, test.dir, froms[index]))
  return { results, totals: value?.totals ?? redoclyTotals(results) }
}

const readSource = (source: string): string | undefined => readFileSync(source, "utf8")

/** The stderr lines fast-lint writes for one API: before, the hidden-problems line, after, the totals. */
const stderrOf = (test: Case, totals: RedoclyTotals, hidden: string, color: boolean): string => {
  const alias = aliases.get(test)
  const line = { path: relative(test.dir, join(test.dir, test.file)), color, ...(alias === undefined ? {} : { alias }) }
  return validatingLine(line) + hidden + validatedLine(line, "<test>ms") + lintSummary(totals, 1, color)
}

/** Redocly's stderr without the lines that are not the dialect's (configuration warnings). */
const lintStderr = (stderr: string): string => {
  const colored = stderr.indexOf("\u001B[90mvalidating ")
  return stderr.slice(colored >= 0 ? colored : Math.max(stderr.indexOf("validating "), 0))
}

const CASES = hasRedocly ? cases() : []

describe.skipIf(CASES.length === 0)("byte-identical to Redocly CLI 2.87.0 on Redocly's own problems", () => {
  for (const test of CASES) {
    it(test.name, () => {
      const linted = resultsOf(test)
      // Redocly stops before linting: a configuration error, or no rules configured
      if (linted === undefined) return
      const { results, totals } = linted
      const options = { cwd: test.dir, version: "2.87.0", readSource, totals }
      for (const format of REDOCLY_FORMAT_NAMES) {
        const expected = lintRun(test, format)
        const actual = formatRedocly(results, format, { ...options, maxProblems: 100000 })
        expect(actual.output, format).toBe(expected.stdout)
        expect(stderrOf(test, totals, actual.hidden, false), `${format} stderr`).toBe(lintStderr(expected.stderr))
      }
      const capped = lintRun(test, "codeframe", [])
      const actual = formatRedocly(results, "codeframe", options)
      expect(actual.output, "codeframe --max-problems 100").toBe(capped.stdout)
      expect(stderrOf(test, totals, actual.hidden, false)).toBe(lintStderr(capped.stderr))
      for (const format of ["codeframe", "stylish", "summary"] as const) {
        const colored = lintRun(test, format, ALL, true)
        const output = formatRedocly(results, format, { ...options, maxProblems: 100000, color: true })
        expect(output.output, `${format} coloured`).toBe(colored.stdout)
        expect(stderrOf(test, totals, "", true), `${format} coloured stderr`).toBe(lintStderr(colored.stderr))
      }
    })
  }
})
