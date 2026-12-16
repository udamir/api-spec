// An input that cannot be read or bundled within the engine's limits: a RangeError while reading or bundling it would
// reject the run and stop a multi-file lint. The input gets one `document-too-deep` error instead (the engine reports
// the same code when a later stage stops at the stack limit).
//
// Reading YAML has no depth limit, but the rules' results on a deep document take memory quadratic in its depth: a
// document nested deeper than the parser's `MAX_DEPTH` is not linted (`DocumentTooDeepError`). What else ends here:
// JavaScript's size limits on a value being built (`Invalid string length`, `Invalid array length`) and the recursion
// of a parser on a document nested thousands of levels deep.

import { DocumentTooDeepError } from "../parse/index.ts"
import { EMPTY_RANGE } from "../core/index.ts"
import { inputPath } from "./input.ts"
import type { Run } from "./result-cache.ts"
import type { AnyInput, LintOptions, Result } from "./types.ts"

const STACK_LIMIT = "Document is nested too deeply: reading stopped at the stack limit"

/** The run of an input that could not be read or bundled because it nests too deeply. */
export const tooDeepRun = (input: AnyInput, options: LintOptions, message = STACK_LIMIT): Run => {
  const source = inputPath(input, options)
  const result: Result = {
    code: "document-too-deep",
    message,
    path: [],
    severity: 0,
    ...(source === undefined ? {} : { source }),
    range: EMPTY_RANGE,
    pointer: "",
  }
  return { results: [result], rules: [] }
}

/**
 * The run, or the `document-too-deep` run when the document nests deeper than the rules can afford (`MAX_DEPTH` of the
 * adapters, D-183) or reading stopped on a RangeError.
 */
export const unlessTooDeep = async (run: Promise<Run>, input: AnyInput, options: LintOptions): Promise<Run> => {
  try {
    return await run
  } catch (error) {
    if (error instanceof DocumentTooDeepError) return tooDeepRun(input, options, error.message)
    if (error instanceof RangeError) return tooDeepRun(input, options)
    throw error
  }
}
