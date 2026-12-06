// An input that cannot be read or bundled within the engine's limits: a RangeError while reading or bundling it would
// reject the run and stop a multi-file lint, as it crashes Spectral. The input gets one `document-too-deep` error
// instead (the engine reports the same code when a later stage stops at the stack limit).
//
// Reading YAML, and JSON through Spectral's `Yaml` parser, has no depth limit (`@aspec/yaml` keeps its own stacks,
// D-178): a deep document is read and the stages after it run. What still ends here: an alias that expands into
// itself (`AliasCycleError`, where Spectral overflows the stack), JavaScript's size limits on a value being built
// (`Invalid string length`, `Invalid array length`), and the recursion of the tolerant `Json` parser of referenced
// `.json` files that `JSON.parse` rejects, on such files nested thousands of levels deep.

import { EMPTY_RANGE } from "@aspec/lint-core"
import { inputPath } from "./input.ts"
import type { Run } from "./result-cache.ts"
import type { AnyInput, LintOptions, Result } from "./types.ts"

/** The run of an input that could not be read or bundled because it nests too deeply. */
export const tooDeepRun = (input: AnyInput, options: LintOptions): Run => {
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
export const unlessTooDeep = async (run: Promise<Run>, input: AnyInput, options: LintOptions): Promise<Run> => {
  try {
    return await run
  } catch (error) {
    if (error instanceof RangeError) return tooDeepRun(input, options)
    throw error
  }
}
