// Parser problems as lint results: code `parser`, a message in lint's words from the parser's error code, severity
// error or warning, the path of the node the problem is in, its range, and the source when the document has one.
// Results are ordered by position, then by message (code point order), so they are the same on every run.

import { codePointCompare } from "../core/index.ts"
import type { JsonPath, LintResult, Range, SeverityNumber } from "../core/index.ts"

/** A problem a parser found: where it is by offsets (`end` exclusive, for the order) and by range. */
export interface ParserProblem {
  readonly message: string
  readonly severity: SeverityNumber
  readonly path: JsonPath
  readonly start: number
  readonly end: number
  readonly range: Range
}

/** The message of a key written more than once in a mapping (the last value is the one read). */
export const duplicateKeyMessage = (key: string): string =>
  `Duplicate key ${JSON.stringify(key)}: a key may appear once in a mapping, the last value is used`

/** The messages of the JSON parser's error codes (jsonc-parser `printParseErrorCode` names). */
const JSON_MESSAGES: Readonly<Record<string, string>> = {
  InvalidSymbol: "Invalid JSON: an unexpected character",
  InvalidNumberFormat: "Invalid JSON: a number is not written as JSON writes numbers",
  PropertyNameExpected: "Invalid JSON: a member name (a string) is expected",
  ValueExpected: "Invalid JSON: a value is expected",
  ColonExpected: "Invalid JSON: a colon is expected after the member name",
  CommaExpected: "Invalid JSON: a comma is expected between members or items",
  CloseBraceExpected: "Invalid JSON: the object is not closed with `}`",
  CloseBracketExpected: "Invalid JSON: the array is not closed with `]`",
  EndOfFileExpected: "Invalid JSON: text after the end of the value",
  InvalidCommentToken: "Invalid JSON: comments are not allowed",
  UnexpectedEndOfComment: "Invalid JSON: a comment is not closed",
  UnexpectedEndOfString: "Invalid JSON: a string is not closed",
  UnexpectedEndOfNumber: "Invalid JSON: a number ends too early",
  InvalidUnicode: "Invalid JSON: an invalid `\\u` escape",
  InvalidEscapeCharacter: "Invalid JSON: an invalid escape in a string",
  InvalidCharacter: "Invalid JSON: a control character in a string must be escaped",
}

/** The message of a JSON parser error code name. */
export const jsonMessage = (name: string): string => JSON_MESSAGES[name] ?? "Invalid JSON"

/** The message of a YAML problem from the reader's description of its code: an error makes the text invalid YAML. */
export const yamlMessage = (message: string, error: boolean): string =>
  error ? `Invalid YAML: ${message}` : `${message.charAt(0).toUpperCase()}${message.slice(1)}`

const byPosition = (a: ParserProblem, b: ParserProblem): number =>
  a.start - b.start || a.end - b.end || codePointCompare(a.message, b.message)

/** The problems as `parser` results, ordered by position. */
export const parserResults = (problems: readonly ParserProblem[], source: string | null): LintResult[] =>
  problems.toSorted(byPosition).map((problem): LintResult => ({
    code: "parser",
    message: problem.message,
    path: problem.path,
    severity: problem.severity,
    ...(source === null ? {} : { source }),
    range: problem.range,
  }))
