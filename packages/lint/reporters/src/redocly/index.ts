// The Redocly dialect (D-54, design 13 §13.6): Redocly CLI 2.87.0's `redocly lint` formats, byte for byte, over fast-lint
// results. A separate entry (`@api-spec/lint-reporters/redocly`), loaded only when a Redocly format is written.

import type { LintResult } from "@api-spec/lint-core"

import { paletteOf } from "./colors.ts"
import { codeclimate, githubActions, json } from "./machine.ts"
import { bySeverity, problemOf, totalsOf, type Problem } from "./problem.ts"
import { codeframe, markdown, stylish, summary } from "./text.ts"
import type { RedoclyFormatName, RedoclyFormatOptions, RedoclyOutput, RedoclyTotals } from "./types.ts"
import { checkstyle, junit } from "./xml.ts"

export type {
  RedoclyFormatName,
  RedoclyFormatOptions,
  RedoclyOutput,
  RedoclyPositions,
  RedoclyTotals,
} from "./types.ts"
export { lintSummary, validatedLine, validatingLine, type ApiLine } from "./summary.ts"
export { totalsOf as redoclyTotals }

interface Run {
  readonly problems: readonly Problem[]
  readonly totals: RedoclyTotals
  readonly options: RedoclyFormatOptions
}

const FORMATTERS: Readonly<Record<RedoclyFormatName, (run: Run) => string>> = {
  codeframe: ({ problems, options }) =>
    codeframe({
      problems,
      colors: paletteOf(options.color === true),
      cwd: options.cwd,
      readSource: options.readSource ?? (() => undefined),
    }),
  stylish: ({ problems, options }) => stylish(problems, paletteOf(options.color === true)),
  json: ({ problems, totals, options }) =>
    json({ problems, totals, version: options.version ?? "2.0", cwd: options.cwd }),
  checkstyle: ({ problems }) => checkstyle(problems),
  codeclimate: ({ problems }) => codeclimate(problems),
  summary: ({ problems, options }) => summary(problems, paletteOf(options.color === true)),
  markdown: ({ problems, totals }) => markdown(problems, totals),
  "github-actions": ({ problems }) => githubActions(problems),
  junit: ({ problems }) => junit(problems),
}

/** Redocly's format names, in its `--format` order. */
export const REDOCLY_FORMAT_NAMES: readonly RedoclyFormatName[] = Object.freeze([
  "stylish",
  "codeframe",
  "json",
  "checkstyle",
  "codeclimate",
  "summary",
  "markdown",
  "github-actions",
  "junit",
])

/** True for the names of `REDOCLY_FORMAT_NAMES`. */
export const isRedoclyFormatName = (name: string): name is RedoclyFormatName => Object.hasOwn(FORMATTERS, name)

/**
 * Formats the results of one API (or, for `checkstyle` and `junit`, of every API of a run) as Redocly's
 * `formatProblems` does: sorted by severity (stable), cut at `maxProblems`; nothing but `json` and `junit` for a run
 * without problems. Results keep the order given within a severity.
 */
export const formatRedocly = (
  results: readonly LintResult[],
  format: RedoclyFormatName,
  options: RedoclyFormatOptions = {},
): RedoclyOutput => {
  const maxProblems = options.maxProblems ?? 100
  const totals = options.totals ?? totalsOf(results)
  const total = results.length + totals.ignored
  const hidden =
    results.length > maxProblems
      ? `< ... ${String(total - maxProblems)} more problems hidden > ${paletteOf(options.color === true).gray("increase with `--max-problems N`")}\n`
      : ""
  if (total === 0 && format !== "json" && format !== "junit") return { output: "", hidden }
  const problems = bySeverity(results.map((result) => problemOf(result, options))).slice(0, maxProblems)
  return { output: FORMATTERS[format]({ problems, totals, options }), hidden }
}
