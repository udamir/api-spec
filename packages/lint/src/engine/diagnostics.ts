// The results a run gives besides its rules': the parser results of every file of the bundle (with the severities
// the ruleset's `parserOptions` set for repeated keys), the bundle's `unresolved-reference` results, and `unrecognized-format` when no
// format of the ruleset matches the document.

import {
  EMPTY_RANGE,
  type Format,
  type LintResult,
  type ParsedDocument,
  type ParserOptions,
  type SeverityOrOff,
} from "../core/index.ts"
import { REFERENCE_CODE, type Bundle } from "../resolve/index.ts"

/** Which diagnostics a run keeps. */
export interface DiagnosticsSelection {
  /** The `unresolved-reference` results (default true). */
  readonly references?: boolean
}

/** The start of the parsers' message of a repeated key (`Duplicate key "k": …`). */
const DUPLICATE_KEY = 'Duplicate key "'

/** The severity `parserOptions` give a parser result: repeated keys have their own (`duplicateKeys`). */
const parserSeverity = (diagnostic: LintResult, options: ParserOptions): SeverityOrOff =>
  diagnostic.message.startsWith(DUPLICATE_KEY) ? options.duplicateKeys : diagnostic.severity

/** The diagnostics of a bundle, in the order the bundle holds them; a severity of -1 drops a parser result. */
export const bundleDiagnostics = (
  bundle: Bundle,
  options: ParserOptions,
  selection: DiagnosticsSelection = {},
): LintResult[] => {
  const references = selection.references !== false
  const out: LintResult[] = []
  for (const diagnostic of bundle.document.diagnostics) {
    if (diagnostic.code === REFERENCE_CODE) {
      if (references) out.push(diagnostic)
      continue
    }
    if (diagnostic.code !== "parser") {
      out.push(diagnostic)
      continue
    }
    const severity = parserSeverity(diagnostic, options)
    if (severity === diagnostic.severity) out.push(diagnostic)
    else if (severity !== -1) out.push({ ...diagnostic, severity })
  }
  return out
}

/** The warning of a document none of the ruleset's formats matches, naming them. */
export const unrecognizedFormat = (entry: ParsedDocument, formats: readonly Format[]): LintResult => ({
  code: "unrecognized-format",
  message: `The document's format is none the rules apply to (${formats.map((format) => format.displayName).join(", ")})`,
  path: [],
  severity: 1,
  ...(entry.source === null ? {} : { source: entry.source }),
  range: EMPTY_RANGE,
})
