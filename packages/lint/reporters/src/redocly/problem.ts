// Results as Redocly CLI's normalized problems: `ruleId`, `error`/`warn`, a location with a source reference relative
// to the working directory, a `#/…` pointer, `reportOnKey` and 1-based line/column positions, `from`, `reference`
// (the documentation URL) and `suggest`.

import type { JsonPath, LintResult, Range, Suggestion } from "@api-spec/lint-core"

import type { RedoclyFormatOptions, RedoclyTotals } from "./types.ts"

/** A 1-based line and column (Redocly's `Loc`). */
export interface Loc {
  readonly line: number
  readonly col: number
}

export interface Place {
  /** The source as the result names it (Redocly's `absoluteRef`). */
  readonly absolute: string
  /** The source as Redocly prints it: an absolute URL unchanged, a path relative to `cwd`. */
  readonly ref: string
  readonly pointer: string
  readonly reportOnKey: boolean
  readonly start: Loc
  readonly end: Loc
}

export type ProblemSeverity = "error" | "warn"

export interface Problem {
  readonly ruleId: string
  readonly severity: ProblemSeverity
  readonly message: string
  readonly location: Place
  readonly from: Place | undefined
  readonly reference: string | undefined
  readonly suggest: readonly Suggestion[]
}

/** Redocly's `isAbsoluteUrl`. */
export const isAbsoluteUrl = (ref: string): boolean => /^(?:https?:\/\/|file:\/\/|data:)/.test(ref)

/** The segments of `path` resolved against `base` (both POSIX), as Node's `path.resolve` folds them. */
const resolvedParts = (base: string, path: string): string[] => {
  const parts: string[] = []
  for (const segment of (path.startsWith("/") ? path : `${base}/${path}`).split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") parts.pop()
    else parts.push(segment)
  }
  return parts
}

/** Node's `path.relative(from, to)` on POSIX paths, `to` resolved against `from`. */
export const nodeRelative = (from: string, to: string): string => {
  const base = resolvedParts("/", from)
  const target = resolvedParts(`/${base.join("/")}`, to)
  let shared = 0
  while (shared < base.length && shared < target.length && base[shared] === target[shared]) shared++
  return [...base.slice(shared).map(() => ".."), ...target.slice(shared)].join("/")
}

/** A source as Redocly prints it (`isAbsoluteUrl(ref) ? ref : path.relative(cwd, ref)`); unchanged without `cwd`. */
export const refOf = (source: string, cwd: string | undefined): string =>
  cwd === undefined || isAbsoluteUrl(source) ? source : nodeRelative(cwd, source)

/** Redocly's pointer of a path: `#/` and the segments with `~` and `/` escaped. */
export const pointerOf = (path: JsonPath): string =>
  `#/${path.map((segment) => String(segment).replaceAll("~", "~0").replaceAll("/", "~1")).join("/")}`

const lineLength = (text: string | undefined, line: number): number | undefined =>
  text?.split(/\r\n|[\n\r]/g)[line]?.length

/**
 * Redocly's `positionsToLoc`: an empty range is 1:1–1:1; the end is the column after the last character, which for
 * a range ending at a line start is the line break before it.
 */
export const locsOf = (range: Range, text: string | undefined): { start: Loc; end: Loc } => {
  const { start, end } = range
  if (start.line === end.line && start.character === end.character)
    return { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } }
  const first = { line: start.line + 1, col: start.character + 1 }
  if (end.character > 0) return { start: first, end: { line: end.line + 1, col: end.character + 1 } }
  return { start: first, end: { line: end.line, col: (lineLength(text, end.line - 1) ?? -1) + 2 } }
}

interface Where {
  readonly source?: string | undefined
  readonly path: JsonPath
  readonly range: Range
  readonly onKey?: boolean | undefined
}

const placeOf = (where: Where, options: RedoclyFormatOptions): Place => {
  const absolute = where.source ?? ""
  const reportOnKey = where.onKey === true
  return {
    absolute,
    ref: refOf(absolute, options.cwd),
    pointer: pointerOf(where.path),
    reportOnKey,
    ...(options.locate?.(absolute, where.path, reportOnKey) ?? locsOf(where.range, options.readSource?.(absolute))),
  }
}

/** Redocly's severities: errors, and warnings for every other severity (Redocly has no info or hint). */
export const severityOf = (result: LintResult): ProblemSeverity => (result.severity === 0 ? "error" : "warn")

/** Redocly rules whose reports never carry a `reference` (no "Reference:" line, no `reference` member). */
const NO_REFERENCE = new Set([
  "struct",
  "no-duplicated-tag-names",
  "no-illogical-composition-keywords",
  "sourceDescriptions-not-empty",
  "outputs-defined",
  "parameters-unique",
])

/** A result as Redocly's normalized problem. */
export const problemOf = (result: LintResult, options: RedoclyFormatOptions): Problem => {
  const from = result.from
  return {
    ruleId: result.code,
    severity: severityOf(result),
    message: result.message,
    location: placeOf(result, options),
    from: from === undefined ? undefined : placeOf({ ...from, source: from.source ?? result.source }, options),
    reference: NO_REFERENCE.has(result.code) ? undefined : result.documentationUrl,
    suggest: result.suggest ?? [],
  }
}

/** Redocly's `getTotals` of results (nothing ignored: suppressed results are not among them). */
export const totalsOf = (results: readonly LintResult[], ignored = 0): RedoclyTotals => {
  const errors = results.filter((result) => result.severity === 0).length
  return { errors, warnings: results.length - errors, ignored }
}

const RANK: Readonly<Record<ProblemSeverity, number>> = { error: 1, warn: 2 }

/** Redocly's order: a stable sort by severity, errors first. */
export const bySeverity = (problems: readonly Problem[]): Problem[] =>
  [...problems].sort((left, right) => RANK[left.severity] - RANK[right.severity])
