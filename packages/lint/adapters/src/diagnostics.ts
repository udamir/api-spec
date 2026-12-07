// Parser diagnostics as Spectral reports them: `formatParserDiagnostics` and `getDiagnosticErrorMessage` of
// spectral-core (code `parser`, prettified message, `source` only when the document has one).

import type { JsonPath, LintResult, Range, Segment, SeverityNumber } from "@api-spec/lint-core"

/** A diagnostic of a parser before Spectral's formatting. */
export interface RawDiagnostic {
  /** The parser's code: `YAMLException`, `YAMLIncompatibleValue` or a jsonc-parser error number. */
  readonly code: string | number
  readonly message: string
  readonly severity: SeverityNumber
  readonly path?: JsonPath
  readonly range: Range
}

const upperFirst = (word: string): string => word.toUpperCase()
const splitWord = (_match: string, end: string, start: string): string => `${end} ${start.toLowerCase()}`

/** spectral-core `getDiagnosticErrorMessage`. */
export const spectralMessage = (diagnostic: RawDiagnostic): string => {
  const path = diagnostic.path
  const key: Segment | undefined = path !== undefined && path.length > 0 ? path[path.length - 1] : undefined
  let message = diagnostic.message.replace(/^[a-z]/, upperFirst)
  if (diagnostic.code !== "YAMLException") message = message.replace(/([a-z])([A-Z])/g, splitWord)
  if (key !== undefined) message = message.replace(/(Duplicate key)/, `$1: ${String(key)}`)
  return message
}

/** spectral-core `formatParserDiagnostics` for one diagnostic. */
export const toParserResult = (diagnostic: RawDiagnostic, source: string | null): LintResult => {
  const result = {
    code: "parser",
    message: spectralMessage(diagnostic),
    path: diagnostic.path ?? [],
    severity: diagnostic.severity,
    range: diagnostic.range,
  }
  return source === null ? result : { ...result, source }
}
