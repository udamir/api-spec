// `markdown`: one GitHub Flavored Markdown table, a row per result in the order given: severity, location
// (`path:line:column`), the tool when any result has one, rule (linked to its documentation when known) and message.
// The table is built as a Markdown tree and written by the Markdown writer, which escapes every cell; the lines of a
// multi-line text are joined by `<br>`.

import type { LintResult } from "../core/index.ts"
import { messageLines, SEVERITY_NAMES } from "./group.ts"
import { writeMarkdown, type MarkdownTree } from "./lazy.ts"
import { position, resultPath } from "./location.ts"
import { ruleIndex } from "./rules.ts"
import type { FormatOptions } from "./types.ts"

// The nodes of the Markdown tree this format writes (the writer's node types, as plain shapes).
interface Text {
  readonly type: "text" | "html"
  readonly value: string
}
interface Link {
  readonly type: "link"
  readonly url: string
  readonly children: PhrasingContent[]
}
type PhrasingContent = Text | Link
interface TableCell {
  readonly type: "tableCell"
  readonly children: PhrasingContent[]
}
interface TableRow {
  readonly type: "tableRow"
  readonly children: TableCell[]
}

const BREAK: PhrasingContent = { type: "html", value: "<br>" }

const textOf = (text: string): PhrasingContent[] =>
  messageLines(text).flatMap((line, index): PhrasingContent[] =>
    index === 0 ? [{ type: "text", value: line }] : [BREAK, { type: "text", value: line }],
  )

const cell = (children: PhrasingContent[]): TableCell => ({ type: "tableCell", children })

const row = (cells: TableCell[]): TableRow => ({ type: "tableRow", children: cells })

export const markdown = (results: readonly LintResult[], options: FormatOptions): string => {
  const rules = ruleIndex(options)
  const withTool = results.some((result) => result.tool !== undefined)
  const header = ["Severity", "Location", ...(withTool ? ["Tool"] : []), "Rule", "Message"]
  const rows = [row(header.map((name) => cell(textOf(name))))]
  for (const result of results) {
    const link = rules.link(result)
    const rule = textOf(result.code)
    rows.push(
      row([
        cell(textOf(SEVERITY_NAMES[result.severity])),
        cell(textOf(`${resultPath(result, options.cwd)}:${position(result)}`)),
        ...(withTool ? [cell(textOf(result.tool ?? ""))] : []),
        cell(link === undefined ? rule : [{ type: "link", url: link, children: rule }]),
        cell(textOf(result.message)),
      ]),
    )
  }
  const tree: MarkdownTree = {
    type: "root",
    children: [{ type: "table", align: header.map(() => null), children: rows }],
  }
  return writeMarkdown(tree)
}
