// `github-actions`: one GitHub Actions workflow command per result,
// `::<error|warning|notice> file=<path>,line=<l>,col=<c>,endLine=<l>,endColumn=<c>,title=<rule>::<message>`.
// Errors are `error`, warnings `warning`, infos and hints `notice`. Columns are sent only for a range within one line
// (the command accepts them only then); `endColumn` is the last character of the range. The documentation link, when
// known, is a second line of the message. Escaping as the workflow command syntax documents it: in the message `%`,
// CR and LF as `%25`, `%0D`, `%0A`; in property values also `:` and `,` as `%3A` and `%2C`.

import type { LintResult, SeverityNumber } from "../core/index.ts"
import { ruleLabel } from "./group.ts"
import { resultPath, startColumn, startLine } from "./location.ts"
import { ruleIndex } from "./rules.ts"
import type { FormatOptions } from "./types.ts"

const COMMANDS: Readonly<Record<SeverityNumber, string>> = { 0: "error", 1: "warning", 2: "notice", 3: "notice" }

const escapeData = (text: string): string => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")

const escapeProperty = (text: string): string => escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C")

const properties = (result: LintResult, options: FormatOptions): [string, string | number][] => {
  const title: [string, string] = ["title", ruleLabel(result)]
  if (result.source === undefined) return [title]
  const { start, end } = result.range
  const file: [string, string] = ["file", resultPath(result, options.cwd)]
  if (start.line !== end.line) return [file, ["line", start.line + 1], ["endLine", end.line + 1], title]
  return [
    file,
    ["line", startLine(result)],
    ["col", startColumn(result)],
    ["endLine", end.line + 1],
    ["endColumn", Math.max(end.character, startColumn(result))],
    title,
  ]
}

export const githubActions = (results: readonly LintResult[], options: FormatOptions): string => {
  const rules = ruleIndex(options)
  return results
    .map((result) => {
      const link = rules.link(result)
      const message = link === undefined ? result.message : `${result.message}\n${link}`
      const list = properties(result, options)
        .map(([name, value]) => `${name}=${escapeProperty(String(value))}`)
        .join(",")
      return `::${COMMANDS[result.severity]} ${list}::${escapeData(message)}\n`
    })
    .join("")
}
