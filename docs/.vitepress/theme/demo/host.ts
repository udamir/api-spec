// The demo's host document: the editor's text read by `@api-spec/yaml` (YAML 1.2, which reads JSON text too) as
// `@api-spec/lint/embed` takes it: the data, the location of a node by path, and the reader's problems as results.

import type { HostDocument, JsonPath, LintResult, Location, Range } from "@api-spec/lint/embed"
import { parseDocument, type Span, type YamlDocument, type YamlIssue } from "@api-spec/yaml"

/** Merge keys on, the last value of a repeated key read (as aspec lint reads YAML files). */
const OPTIONS = { merge: true, duplicateKeys: "last" } as const

/** The range of a span without the blanks and line breaks a block node ends with. */
const rangeOf = (text: string, span: Span): Range => {
  let end = span.end
  while (end > span.start && /\s/.test(text.charAt(end - 1))) end--
  const before = text.slice(0, end)
  const line = before.split("\n").length - 1
  return {
    start: { line: span.line - 1, character: span.column - 1 },
    end: { line, character: end - (before.lastIndexOf("\n") + 1) },
  }
}

/** The longest prefix of `path` that is a node of the document. */
const existing = (document: YamlDocument, path: JsonPath): JsonPath | undefined => {
  for (let length = path.length; length >= 0; length--) {
    const prefix = path.slice(0, length)
    if (document.locate(prefix) !== undefined) return prefix
  }
  return undefined
}

const diagnostic = (text: string, source: string, issue: YamlIssue, severity: 0 | 1): LintResult => ({
  code: "parser",
  message: issue.message,
  path: [],
  severity,
  source,
  range: rangeOf(text, issue.span),
})

/** The editor's text as a host document named `source`. */
export const hostDocument = (text: string, source: string): HostDocument => {
  const document = parseDocument(text, OPTIONS)
  const locate = (path: JsonPath, closest: boolean): Location | undefined => {
    const found = closest ? existing(document, path) : path
    const span = found === undefined ? undefined : document.locate(found)
    return span === undefined ? undefined : { source, range: rangeOf(text, span) }
  }
  return {
    data: document.data,
    source,
    locate,
    diagnostics: [
      ...document.errors.map((issue) => diagnostic(text, source, issue, 0)),
      ...document.warnings.map((issue) => diagnostic(text, source, issue, 1)),
    ],
  }
}
