// YAML documents through `@api-spec/yaml`: YAML 1.2 with the core schema, `<<` merge keys (API descriptions use them),
// aliases as shared values, no depth limit. A key written twice in a mapping is an error and its last value is read
// (as for JSON). The first syntax error ends the document: its data is then null. JSON text takes the JSON path
// (json.ts), which reads the same data faster.

import { parse as parseYamlValue, parseDocument as readYaml } from "@api-spec/yaml"
import type { Span, YamlDocument, YamlIssue } from "@api-spec/yaml"

import { isObjectLike } from "../core/index.ts"
import type { JsonPath, Location, Range, Segment } from "../core/index.ts"
import { checkDepth, dataDepth } from "./depth.ts"
import { duplicateKeyMessage, parserResults, yamlMessage } from "./diagnostics.ts"
import type { ParserProblem } from "./diagnostics.ts"
import { tryJsonParse, validJsonDocument } from "./json.ts"
import type { TextDocument } from "./types.ts"

const OPTIONS = { merge: true, duplicateKeys: "last" } as const

/** A `$ref` key, written plainly or with an escape of `$`. */
const REF = /\$ref|\\(?:x24|u0024|U00000024)/

const isBlank = (code: number): boolean => code === 32 || code === 9 || code === 10 || code === 13

const isBreak = (code: number): boolean => code === 10 || code === 13

/** Characters that end an anchor name (and flow indicators): an anchor needs at least one other character. */
const endsName = (code: number): boolean =>
  Number.isNaN(code) || isBlank(code) || code === 44 || code === 91 || code === 93 || code === 123 || code === 125

/**
 * True when the text may hold an anchor (`&name` where a node can start): without one a document has no alias, so no
 * value of its data is shared.
 */
const mayHaveAnchor = (text: string): boolean => {
  for (let at = text.indexOf("&"); at !== -1; at = text.indexOf("&", at + 1)) {
    const before = at === 0 ? 32 : text.charCodeAt(at - 1)
    if ((isBlank(before) || before === 44 || before === 91 || before === 123) && !endsName(text.charCodeAt(at + 1))) {
      return true
    }
  }
  return false
}

/** The offset after the last character of `[start, end)` that is not a blank or a line break. */
const contentEnd = (text: string, start: number, end: number): number => {
  let at = end
  while (at > start && isBlank(text.charCodeAt(at - 1))) at--
  return at
}

/**
 * The range of a span, ending after its last character that is not a blank or a line break (a block collection or a
 * block scalar ends with the line break of its last line).
 */
const rangeOf = (text: string, span: Span): Range => {
  const start = { line: span.line - 1, character: span.column - 1 }
  const end = contentEnd(text, span.start, span.end)
  if (end === span.end) return { start, end: { line: span.endLine - 1, character: span.endColumn - 1 } }
  let line = span.endLine - 1
  for (let at = end; at < span.end; at++) {
    const code = text.charCodeAt(at)
    if (code === 10 || (code === 13 && text.charCodeAt(at + 1) !== 10)) line--
  }
  let lineStart = end
  while (lineStart > 0 && !isBreak(text.charCodeAt(lineStart - 1))) lineStart--
  return { start, end: { line, character: end - lineStart } }
}

/** True when the first character that is not a blank or a line break opens a JSON object or array. */
const looksLikeJson = (text: string): boolean => {
  let at = 0
  while (isBlank(text.charCodeAt(at))) at++
  const code = text.charCodeAt(at)
  return code === 123 || code === 91
}

const keysOf = (value: object): readonly Segment[] =>
  Array.isArray(value) ? value.map((_, index) => index) : Object.keys(value)

/** Where a member or item is written: from its key (if any) to the end of its value. */
const memberSpan = (document: YamlDocument, path: JsonPath): { start: number; end: number } | undefined => {
  const value = document.locate(path)
  if (value === undefined) return undefined
  const key = document.locate(path, { key: true })
  return key === undefined ? value : { start: key.start, end: Math.max(key.end, value.end) }
}

const contains = (span: { start: number; end: number }, offset: number): boolean =>
  span.start <= offset && (offset < span.end || offset === span.start)

/** The path of the deepest node written around `offset` (the data has no cycle: `checkDepth` refuses one). */
const pathAt = (document: YamlDocument, offset: number): Segment[] => {
  const path: Segment[] = []
  let value: unknown = document.data
  descend: while (isObjectLike(value)) {
    for (const segment of keysOf(value)) {
      const span = memberSpan(document, [...path, segment])
      if (span === undefined || !contains(span, offset)) continue
      path.push(segment)
      value = Reflect.get(value, segment) as unknown
      continue descend
    }
    break
  }
  return path
}

/** The key a repeated-key issue names, from its text. */
const keyText = (text: string, span: Span): string => {
  const written = text.slice(span.start, span.end)
  try {
    return String(parseYamlValue(written))
  } catch {
    return written
  }
}

/** A problem of the reader as a `parser` problem: errors are errors, except that a repeated key is always one. */
const problemOf = (text: string, document: YamlDocument, issue: YamlIssue, error: boolean): ParserProblem => {
  const { start, end } = issue.span
  const range = rangeOf(text, issue.span)
  const path = pathAt(document, start)
  if (issue.code !== "duplicate-key") {
    return { message: yamlMessage(issue.message, error), severity: error ? 0 : 1, path, start, end, range }
  }
  // the repeated key whose value is read is the member found; an earlier one is named by its text
  const member = path.length === 0 ? undefined : document.locate(path, { key: true })
  const key = member?.start === start ? String(path.at(-1)) : keyText(text, issue.span)
  return {
    message: duplicateKeyMessage(key),
    severity: 0,
    path: member?.start === start ? path : [...path, key],
    start,
    end,
    range,
  }
}

/** The document of a YAML text that is not JSON. */
const yamlDocument = (text: string, source: string | null): TextDocument => {
  const document = readYaml(text, OPTIONS)
  checkDepth(dataDepth(document.data, mayHaveAnchor(text)))
  const problems = [
    ...document.errors.map((issue) => problemOf(text, document, issue, true)),
    ...document.warnings.map((issue) => problemOf(text, document, issue, false)),
  ]
  /** The longest prefix of `path` that is a node, or undefined when there is no node at all. */
  const existing = (path: JsonPath): JsonPath | undefined => {
    for (let length = path.length; length >= 0; length--) {
      const prefix = length === path.length ? path : path.slice(0, length)
      if (document.locate(prefix) !== undefined) return prefix
    }
    return undefined
  }
  const at = (path: JsonPath | undefined, key: boolean): Location | undefined => {
    const span = path === undefined ? undefined : document.locate(path, { key })
    return span === undefined ? undefined : { source, range: rangeOf(text, span) }
  }
  return {
    source,
    data: document.data,
    diagnostics: parserResults(problems, source),
    index: { hasRefs: REF.test(text) },
    locate: (path: JsonPath, closest: boolean): Location | undefined => at(closest ? existing(path) : path, false),
    locateKey: (path: JsonPath, closest: boolean): Location | undefined => at(closest ? existing(path) : path, true),
  }
}

/**
 * Parses YAML 1.2 (core schema, merge keys). Throws `DocumentTooDeepError` for a document nested deeper than
 * `MAX_DEPTH` or an alias that contains itself.
 */
export const parseYaml = (text: string, source: string | null): TextDocument => {
  const json = looksLikeJson(text) ? tryJsonParse(text) : undefined
  return json === undefined ? yamlDocument(text, source) : validJsonDocument(text, source, json.value)
}
