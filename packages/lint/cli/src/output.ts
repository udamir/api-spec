// Results to the outputs, as Spectral CLI writes them: `--display-only-failures` filtering, documentation URLs only
// with `--show-documentation-url`, every format to its output, then the exit status or the "No results" line.

import { resolve } from "node:path"
import type { LintResult, Severity } from "@fast-lint/core"
import { formatResults, type FormatOptions, type RuleMeta } from "@fast-lint/reporters"
import type { RuleInfo } from "fast-lint"
import type { LintSettings } from "./command.ts"
import type { CliIO } from "./io.ts"
import type { FailSeverity } from "./options.ts"

const SEVERITY: Readonly<Record<FailSeverity, Severity>> = { error: 0, warn: 1, info: 2, hint: 3 }

export const STDOUT = "<stdout>"

/** True when a result is at or above the fail severity. */
const failing = (result: LintResult, failSeverity: FailSeverity): boolean => result.severity <= SEVERITY[failSeverity]

/** The results as the formats see them: Spectral's fields only. */
const shown = (results: readonly LintResult[], settings: LintSettings): LintResult[] =>
  results
    .filter((result) => !settings.displayOnlyFailures || failing(result, settings.failSeverity))
    .map(({ code, message, path, severity, source, range, documentationUrl }) => ({
      code,
      message,
      path,
      severity,
      range,
      ...(source === undefined ? {} : { source }),
      ...(settings.showDocumentationUrl && documentationUrl !== undefined ? { documentationUrl } : {}),
    }))

const ruleMetas = (rules: readonly RuleInfo[]): RuleMeta[] =>
  rules.map((rule) => ({
    name: rule.name,
    ...(rule.description === undefined ? {} : { description: rule.description }),
    ...(rule.documentationUrl === undefined ? {} : { documentationUrl: rule.documentationUrl }),
  }))

export interface Outcome {
  readonly results: readonly LintResult[]
  readonly rules: readonly RuleInfo[]
  readonly version: string
}

const formatOptions = (outcome: Outcome, settings: LintSettings, io: CliIO, toStdout: boolean): FormatOptions => ({
  failSeverity: SEVERITY[settings.failSeverity],
  cwd: io.cwd,
  color: toStdout && io.color,
  width: toStdout ? io.width : undefined,
  rules: ruleMetas(outcome.rules),
  toolVersion: outcome.version,
  spectralCompat: settings.spectralCompat,
})

/** Writes every format to its output and returns the exit status (Spectral's `severeEnoughToFail`). */
export const report = async (outcome: Outcome, settings: LintSettings, io: CliIO): Promise<number> => {
  const results = shown(outcome.results, settings)
  for (const [format, target] of settings.outputs) {
    const text = formatResults(results, format, formatOptions(outcome, settings, io, target === STDOUT))
    if (target === STDOUT) await io.stdout(text)
    else await io.writeFile(resolve(io.cwd, target), text)
  }
  if (results.length > 0) return results.some((result) => failing(result, settings.failSeverity)) ? 1 : 0
  if (settings.quiet) return 0
  const higher = settings.failSeverity === "error" ? "" : "or higher "
  await io.stdout(`No results with a severity of '${settings.failSeverity}' ${higher}found!\n`)
  return 0
}
