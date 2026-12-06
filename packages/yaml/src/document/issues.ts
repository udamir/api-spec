// The problems `parseDocument` finds, kept as offsets while the document is composed (a block collection's end is
// known only when it closes, so an issue about it names its table row) and turned into spans with lines and columns
// once, at the end.

/* oxlint-disable typescript/no-unsafe-type-assertion -- table rows and offset pairs are read within their length */
import type { LineIndex, Span } from "../scanner/error.ts"
import type { NodeTable } from "./table.ts"

/** A problem of a document: a stable code, a message, where it is, and for a repeated key the earlier definitions. */
export interface YamlIssue {
  /** A stable code for the kind of problem (`duplicate-key`, `alias`, a syntax error's code …). */
  readonly code: string
  /** What is wrong, without the position. */
  readonly message: string
  /** Where it is. */
  readonly span: Span
  /** The spans of the earlier definitions of a repeated key (`duplicate-key`), in text order. */
  readonly related?: readonly Span[]
}

/** An issue in the making: offsets, or a table row whose span is read at the end. */
export interface PendingIssue {
  readonly code: string
  readonly message: string
  readonly warning: boolean
  start: number
  end: number
  /** The table row whose value span is the issue's (-1: `start`, `end`). */
  readonly row: number
  readonly related: readonly number[] | undefined
}

/** The messages of the codes `parseDocument` adds (the scanner's own errors carry theirs). */
export const MESSAGES: Readonly<Record<string, string>> = {
  alias: "an alias is outside the JSON data model",
  anchor: "an anchor is outside the JSON data model",
  tag: "a tag outside the core schema is outside the JSON data model",
  "non-string-key": "a mapping key that is not a string is outside the JSON data model",
  "complex-key": "a collection as a mapping key is outside the JSON data model",
  "non-finite-number": "an infinite number or NaN is outside the JSON data model",
  "inexact-integer": "an integer that a JavaScript number cannot hold exactly is outside the JSON data model",
  "too-deep": "the document nests deeper than 256 levels",
  "duplicate-key": "a key is defined twice in a mapping",
  "extra-document": "a second document",
  "conflict-marker": "a merge-conflict marker line",
  "undefined-alias": "an alias names an anchor that is not defined before it",
  "invalid-merge": "a merge key's value must be a mapping or a sequence of mappings",
  "unknown-tag": "a tag the schema does not know: the node's content is read as it is",
  "invalid-tagged-value": "a tag of a scalar on a collection, or of the other kind of collection",
  "flow-indentation":
    "a flow collection's end is not indented past its block (an error in YAML 1.2, read as js-yaml and libyaml read it)",
  "yaml-1.1-line-break":
    "a YAML 1.1 document holds a character that YAML 1.1 reads as a line break, YAML 1.2 as content",
}

/** The final issues, split into errors and warnings. */
export const finish = (
  pending: readonly PendingIssue[],
  table: NodeTable,
  lines: LineIndex,
): { errors: YamlIssue[]; warnings: YamlIssue[] } => {
  const errors: YamlIssue[] = []
  const warnings: YamlIssue[] = []
  for (const issue of pending) {
    const row = issue.row
    const start = row === -1 ? issue.start : (table.start[row] as number)
    const end = row === -1 ? issue.end : (table.end[row] as number)
    const span = lines.span(start, end)
    const related = issue.related
    const out: YamlIssue =
      related === undefined
        ? { code: issue.code, message: issue.message, span }
        : { code: issue.code, message: issue.message, span, related: pairs(related, lines) }
    ;(issue.warning ? warnings : errors).push(out)
  }
  return { errors, warnings }
}

/** Spans from `start`, `end` pairs. */
const pairs = (offsets: readonly number[], lines: LineIndex): Span[] => {
  const spans: Span[] = []
  for (let i = 0; i < offsets.length; i += 2) spans.push(lines.span(offsets[i] as number, offsets[i + 1] as number))
  return spans
}
