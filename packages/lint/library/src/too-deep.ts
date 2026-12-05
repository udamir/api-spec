// A document nested deeper than the JavaScript stack allows: reading or bundling it (the parsers and the reference
// bundler recurse once per level) throws a RangeError, which would reject the run and stop a multi-file lint, as it
// crashes Spectral. The input gets one `document-too-deep` error instead (the engine reports the same code when a
// later stage stops at the stack limit).

import { EMPTY_RANGE } from "@aspec/lint-core"
import { inputPath } from "./input.ts"
import type { Run } from "./result-cache.ts"
import type { LintInput, LintOptions, Result } from "./types.ts"

/** The run of an input that could not be read or bundled because it nests too deeply. */
export const tooDeepRun = (input: LintInput, options: LintOptions): Run => {
  const source = inputPath(input, options)
  const result: Result = {
    code: "document-too-deep",
    message: "Document is nested too deeply: reading stopped at the stack limit",
    path: [],
    severity: 0,
    ...(source === undefined ? {} : { source }),
    range: EMPTY_RANGE,
    pointer: "",
  }
  return { results: [result], rules: [] }
}

/** The run, or the `document-too-deep` run when it stopped at the stack limit. */
export const unlessTooDeep = async (run: Promise<Run>, input: LintInput, options: LintOptions): Promise<Run> => {
  try {
    return await run
  } catch (error) {
    if (error instanceof RangeError) return tooDeepRun(input, options)
    throw error
  }
}
