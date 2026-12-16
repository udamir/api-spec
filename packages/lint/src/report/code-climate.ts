// `code-climate` (alias `gitlab`): a JSON array of Code Climate issues, the GitLab code quality report. Each issue:
// `type` "issue", `check_name` the rule (`tool/code` for an external tool), `description` the message, `categories`
// ["Style"], `severity` (errors `major`, warnings `minor`, infos and hints `info`), `fingerprint`, and `location` with
// `path` and 1-based `positions` (`begin` and `end`, line and column). The fingerprint is the MD5 hex digest of the
// rule, path, JSON pointer and message, so it stays the same when lines move; a repeat of the same issue gets the
// digest of those and its occurrence number, so fingerprints are unique.

import { createHash } from "node:crypto"
import type { LintResult, SeverityNumber } from "../core/index.ts"
import { ruleLabel } from "./group.ts"
import { pointer, resultPath } from "./location.ts"
import type { FormatOptions } from "./types.ts"

const SEVERITIES: Readonly<Record<SeverityNumber, string>> = { 0: "major", 1: "minor", 2: "info", 3: "info" }

const md5 = (value: unknown): string => createHash("md5").update(JSON.stringify(value)).digest("hex")

export const codeClimate = (results: readonly LintResult[], options: FormatOptions): string => {
  const seen = new Map<string, number>()
  const issues = results.map((result) => {
    const path = resultPath(result, options.cwd)
    const identity = [ruleLabel(result), path, pointer(result.path), result.message]
    const base = md5(identity)
    const occurrence = seen.get(base) ?? 0
    seen.set(base, occurrence + 1)
    const { start, end } = result.range
    return {
      type: "issue",
      check_name: ruleLabel(result),
      description: result.message,
      categories: ["Style"],
      severity: SEVERITIES[result.severity],
      fingerprint: occurrence === 0 ? base : md5([...identity, occurrence]),
      location: {
        path,
        positions: {
          begin: { line: start.line + 1, column: start.character + 1 },
          end: { line: end.line + 1, column: end.character + 1 },
        },
      },
    }
  })
  return `${JSON.stringify(issues, null, 2)}\n`
}
