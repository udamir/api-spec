// Spectral 6.17.1's formatters (spectral-formatters 1.6.0) and their libraries, for differential tests.

import { createRequire } from "node:module"

import type { LintResult } from "../../src/core/index.ts"

import type { FormatName, FormatOptions, RuleMeta } from "../../src/report/types.ts"

const rootRequire = createRequire(import.meta.url)
const formattersPath = rootRequire.resolve("@stoplight/spectral-formatters")
/** `require` from inside spectral-formatters: its own chalk, cliui, @stoplight/path and so on. */
export const formatterRequire = createRequire(formattersPath)
const cliuiRequire = createRequire(formatterRequire.resolve("cliui"))
/** `require` from inside cliui: wrap-ansi, string-width, strip-ansi. */
export const libRequire = createRequire(cliuiRequire.resolve("wrap-ansi"))

type SpectralFormatter = (results: readonly LintResult[], options: { failSeverity: number }, ctx: unknown) => string

const formatters = formatterRequire(formattersPath) as Record<string, SpectralFormatter>
const chalk = formatterRequire("chalk") as { level: number }

const SPECTRAL_NAMES: Record<FormatName, string> = {
  json: "json",
  stylish: "stylish",
  junit: "junit",
  html: "html",
  text: "text",
  teamcity: "teamcity",
  pretty: "pretty",
  "github-actions": "githubActions",
  sarif: "sarif",
  "code-climate": "codeClimate",
  gitlab: "codeClimate",
  markdown: "markdown",
}

/** A Spectral `Ruleset` look-alike with what the formatters read from it. */
const fakeRuleset = (rules: readonly RuleMeta[] | undefined): unknown => ({
  rules: Object.fromEntries(
    (rules ?? []).map((rule) => [
      rule.name,
      {
        name: rule.name,
        description: rule.description ?? null,
        documentationUrl: rule.documentationUrl ?? null,
        owner: { definition: { documentationUrl: rule.rulesetDocumentationUrl } },
      },
    ]),
  ),
})

/** Sets `process.stdout.columns`, which Spectral's pretty formatter reads; returns the restore function. */
const setColumns = (width: number | undefined): (() => void) => {
  const stdout = process.stdout as { columns?: number | undefined }
  const own = Object.getOwnPropertyDescriptor(stdout, "columns")
  Object.defineProperty(stdout, "columns", { value: width, configurable: true, writable: true })
  return () => {
    if (own === undefined) delete stdout.columns
    else Object.defineProperty(stdout, "columns", own)
  }
}

export const TOOL_VERSION = "9.8.7"
export const TOOL_URI = "https://example.com/fast-lint"

/**
 * Spectral's output for `format`, run with the same options (cwd = `process.cwd()`), normalised for fast-lint's
 * documented deviations: the HTML date, the SARIF tool.
 */
export const spectralFormat = (results: readonly LintResult[], format: FormatName, options: FormatOptions): string => {
  if (options.cwd !== undefined && options.cwd !== process.cwd()) throw new Error("the oracle runs in process.cwd()")
  const restore = setColumns(options.width)
  chalk.level = options.color === true ? 1 : 0
  try {
    const output = formatters[SPECTRAL_NAMES[format]]!(
      structuredClone(results),
      { failSeverity: options.failSeverity ?? 0 },
      { ruleset: fakeRuleset(options.rules), spectralVersion: "6.17.1" },
    )
    return normalise(output, format)
  } finally {
    chalk.level = 0
    restore()
  }
}

const normalise = (output: string, format: FormatName): string => {
  if (format === "html") return output.replace(/ - Generated on [^\n]*/, "")
  if (format === "sarif")
    return output
      .replace('"name": "spectral",', '"name": "aspec",')
      .replace('"version": "6.17.1",', `"version": "${TOOL_VERSION}",`)
      .replace('"informationUri": "https://github.com/stoplightio/spectral"', `"informationUri": "${TOOL_URI}"`)
  return output
}
