// Documents nested deeper than the JavaScript stack allows. The query walk, the model crawl and reference resolution
// recurse once per level; a stack overflow there (outside a rule's function, whose errors are `rule-error` results)
// would reject the whole run, as it crashes Spectral. Instead the stage stops, the run keeps the results of the other
// stages (and what the stage reported before it stopped), and the document gets one `document-too-deep` error.

import { EMPTY_RANGE, type LintResult, type ParsedDocument } from "@api-spec/lint-core"

export const TOO_DEEP = "document-too-deep"

/** The stages of a run that can stop at the stack limit. */
export type Stage = "formats" | "spectral" | "native" | "results"

const STAGE_NAMES: Readonly<Record<Stage, string>> = {
  formats: "format detection",
  spectral: "the Spectral rules",
  native: "the native rules",
  results: "result mapping",
}

/** The diagnostic of a stage that stopped at the stack limit. */
export const tooDeep = (entry: ParsedDocument, stage: Stage): LintResult => ({
  code: TOO_DEEP,
  message: `Document is nested too deeply: ${STAGE_NAMES[stage]} stopped at the stack limit`,
  path: [],
  severity: 0,
  ...(entry.source === null ? {} : { source: entry.source }),
  range: EMPTY_RANGE,
})

/** Appends every item (a spread `push` overflows the stack on some 100,000 items). */
export const appendAll = <T>(target: T[], items: readonly T[]): void => {
  for (const item of items) target.push(item)
}

/** The stage's value, or `undefined` when it stopped at the stack limit. */
export const untilOverflow = <T>(stage: () => T): T | undefined => {
  try {
    return stage()
  } catch (error) {
    if (error instanceof RangeError) return undefined
    throw error
  }
}

/** Runs a stage; true when it stopped at the stack limit (a RangeError: V8's overflow, or an invalid length). */
export const overflowed = (stage: () => void): boolean => {
  try {
    stage()
    return false
  } catch (error) {
    if (error instanceof RangeError) return true
    throw error
  }
}
