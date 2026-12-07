// Differential test over results that Spectral 6.17.1 produces on corpus documents (spectral:oas, spectral:asyncapi):
// every format must be byte-identical to spectral-formatters 1.6.0 up to the documented deviations.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"

import { describe, expect, it } from "vite-plus/test"

import type { LintResult } from "../../src/core/index.ts"

import { FORMAT_NAMES, formatResults } from "../../src/report/index.ts"
import type { FormatOptions, RuleMeta } from "../../src/report/types.ts"
import { spectralFormat, TOOL_URI, TOOL_VERSION } from "./oracle.ts"

const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"
const FULL = process.env["FAST_LINT_FULL"] === "1"

const require = createRequire(import.meta.url)

interface SpectralRule {
  name: string
  description: string | null
  documentationUrl: string | null
  owner: { definition: { documentationUrl?: string } } | null
}
interface SpectralInstance {
  setRuleset: (ruleset: unknown) => void
  run: (document: unknown) => Promise<LintResult[]>
  ruleset: { rules: Record<string, SpectralRule> }
}
const core = require("@stoplight/spectral-core") as {
  Spectral: new () => SpectralInstance
  Document: new (text: string, parser: unknown, source: string) => unknown
}
const parsers = require("@stoplight/spectral-parsers") as { Yaml: unknown; Json: unknown }
const rulesets = require("@stoplight/spectral-rulesets") as { oas: unknown; asyncapi: unknown }

/** A deterministic sample: every n-th document below 300 kB, or every document with FAST_LINT_FULL=1. */
const documents = (): string[] => {
  if (!existsSync(CORPUS)) return []
  const files = readdirSync(CORPUS)
    .filter((name) => /^(oas|aas)-.*\.(json|ya?ml)$/.test(name))
    .sort()
  if (FULL) return files
  const small = files.filter((name) => statSync(join(CORPUS, name)).size < 300_000)
  return small.filter((_, i) => i % Math.ceil(small.length / 8) === 0)
}

const lint = async (name: string): Promise<{ results: LintResult[]; rules: RuleMeta[] }> => {
  const spectral = new core.Spectral()
  spectral.setRuleset(name.startsWith("aas-") ? rulesets.asyncapi : rulesets.oas)
  const path = join(CORPUS, name)
  const parser = name.endsWith(".json") ? parsers.Json : parsers.Yaml
  const results = await spectral.run(new core.Document(readFileSync(path, "utf8"), parser, path))
  const rules = Object.values(spectral.ruleset.rules).map((rule) => ({
    name: rule.name,
    description: rule.description ?? undefined,
    documentationUrl: rule.documentationUrl ?? undefined,
    rulesetDocumentationUrl: rule.owner?.definition.documentationUrl,
  }))
  return { results, rules }
}

const DOCUMENTS = documents()

describe.skipIf(DOCUMENTS.length === 0)(
  "byte-identical to Spectral 6.17.1 on Spectral's own results (spectralCompat)",
  () => {
    for (const name of DOCUMENTS) {
      it(name, async () => {
        const { results, rules } = await lint(name)
        const base: FormatOptions = {
          cwd: process.cwd(),
          rules,
          toolVersion: TOOL_VERSION,
          toolInformationUri: TOOL_URI,
          spectralCompat: true,
        }
        const withDocs = results.map((result) => ({
          ...result,
          documentationUrl: `https://example.com/${result.code}`,
        }))
        for (const format of FORMAT_NAMES) {
          const variants: FormatOptions[] = [
            base,
            { ...base, failSeverity: 3 },
            { ...base, color: true, width: 160 },
            { ...base, width: 100 },
          ]
          for (const options of variants) {
            expect(
              formatResults(results, format, options),
              `${format} ${JSON.stringify({ ...options, rules: undefined })}`,
            ).toBe(spectralFormat(results, format, options))
          }
          expect(formatResults(withDocs, format, base), `${format} with documentation URLs`).toBe(
            spectralFormat(withDocs, format, base),
          )
        }
      })
    }
  },
)
