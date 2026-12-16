// `teamcity`: TeamCity service messages. Before the first result of a rule, an `inspectionType` message declares it
// (`id` the rule, `name` the code, `category` the tool or `aspec`, `description` the rule's description or code); each
// result is an `inspection` message (`typeId`, `message`, `file`, `line`, `SEVERITY`: ERROR, WARNING, INFO or
// WEAK WARNING). `file` is left out for a result without a source. Values escape `|`, `'`, `[`, `]`, LF, CR, U+0085,
// U+2028 and U+2029 as `||`, `|'`, `|[`, `|]`, `|n`, `|r`, `|x`, `|l` and `|p`.

import type { LintResult, SeverityNumber } from "../core/index.ts"
import { ruleLabel } from "./group.ts"
import { displayPath, startLine } from "./location.ts"
import { ruleIndex } from "./rules.ts"
import type { FormatOptions } from "./types.ts"

const SEVERITIES: Readonly<Record<SeverityNumber, string>> = { 0: "ERROR", 1: "WARNING", 2: "INFO", 3: "WEAK WARNING" }

const escape = (value: string): string =>
  value
    .replaceAll("|", "||")
    .replaceAll("'", "|'")
    .replaceAll("[", "|[")
    .replaceAll("]", "|]")
    .replaceAll("\n", "|n")
    .replaceAll("\r", "|r")
    .replaceAll("\u0085", "|x")
    .replaceAll("\u2028", "|l")
    .replaceAll("\u2029", "|p")

type Entry = readonly [string, string | number]

const serviceMessage = (name: string, entries: readonly Entry[]): string =>
  `##teamcity[${name}${entries.map(([key, value]) => ` ${key}='${escape(String(value))}'`).join("")}]\n`

export const teamcity = (results: readonly LintResult[], options: FormatOptions): string => {
  const rules = ruleIndex(options)
  const declared = new Set<string>()
  let out = ""
  for (const result of results) {
    const id = ruleLabel(result)
    if (!declared.has(id)) {
      declared.add(id)
      out += serviceMessage("inspectionType", [
        ["id", id],
        ["name", result.code],
        ["category", result.tool ?? "aspec"],
        ["description", rules.of(result)?.description ?? result.code],
      ])
    }
    const file: Entry[] = result.source === undefined ? [] : [["file", displayPath(result.source, options.cwd)]]
    out += serviceMessage("inspection", [
      ["typeId", id],
      ["message", result.message],
      ...file,
      ["line", startLine(result)],
      ["SEVERITY", SEVERITIES[result.severity]],
    ])
  }
  return out
}
