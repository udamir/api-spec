// `text`: one line per result, `<path>:<line>:<column> <severity> <rule> <message>`, in the order given, without colour.
// The rule is `tool/code` for a result of an external tool. Continuation lines of a multi-line message are indented by
// two spaces.

import type { LintResult } from "../core/index.ts"
import { messageLines, ruleLabel, SEVERITY_NAMES } from "./group.ts"
import { position, resultPath } from "./location.ts"
import type { FormatOptions } from "./types.ts"

export const text = (results: readonly LintResult[], options: FormatOptions): string =>
  results
    .map((result) => {
      const head = `${resultPath(result, options.cwd)}:${position(result)} ${SEVERITY_NAMES[result.severity]} ${ruleLabel(result)}`
      return `${head} ${messageLines(result.message).join("\n  ")}\n`
    })
    .join("")
