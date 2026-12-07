// Diagnostics before rule results, in Spectral's order: parser diagnostics of referenced documents, reference errors,
// then the entry's parser diagnostics with the ruleset's `parserOptions` (spectral-core `_filterParserErrors`), and
// `unrecognized-format`.

import {
  EMPTY_RANGE,
  type Format,
  type LintResult,
  type ParserOptions,
  type ParsedDocument,
  type SeverityOrOff,
} from "@api-spec/lint-core"
import type { Bundle } from "@api-spec/lint-resolver"
import { appendAll } from "./too-deep.ts"

const severityOf = (diagnostic: LintResult, options: ParserOptions): SeverityOrOff | undefined => {
  if (diagnostic.message.startsWith("Mapping key must be a string scalar rather than"))
    return options.incompatibleValues
  if (diagnostic.message.startsWith("Duplicate key")) return options.duplicateKeys
  return undefined
}

/** The entry's diagnostics: duplicate-key and incompatible-value parser diagnostics get the configured severity. */
export const entryDiagnostics = (diagnostics: readonly LintResult[], options: ParserOptions): LintResult[] => {
  const out: LintResult[] = []
  for (const diagnostic of diagnostics) {
    const severity = diagnostic.code === "parser" ? severityOf(diagnostic, options) : undefined
    if (severity === undefined) out.push(diagnostic)
    else if (severity !== -1) out.push({ ...diagnostic, severity })
  }
  return out
}

const splitWord = (_match: string, end: string, start: string): string => `${end} ${start.toLowerCase()}`

/**
 * spectral-core formats the parser diagnostics of a referenced document twice (`Document` and `parseResolveResult`
 * both call `formatParserDiagnostics`): the second `getDiagnosticErrorMessage` splits camel case and repeats the key
 * of a duplicate (`Duplicate key: a: a`).
 */
export const formatAgain = (diagnostic: LintResult): LintResult => {
  if (diagnostic.code !== "parser") return diagnostic
  const key = diagnostic.path.at(-1)
  let message = diagnostic.message.replace(/^[a-z]/, (letter) => letter.toUpperCase())
  message = message.replace(/([a-z])([A-Z])/g, splitWord)
  if (key !== undefined) message = message.replace(/(Duplicate key)/, `$1: ${key}`)
  return message === diagnostic.message ? diagnostic : { ...diagnostic, message }
}

/** Which diagnostics of a bundle are reported. */
export interface DiagnosticsSelection {
  /** The `invalid-ref` diagnostics (default true). */
  readonly references?: boolean
  /** `parserOptions` apply to the referenced documents too (Redocly's diagnostics; default false, as Spectral). */
  readonly everywhere?: boolean
}

/** Every diagnostic of a bundle, in Spectral's order. */
export const bundleDiagnostics = (
  bundle: Bundle,
  options: ParserOptions,
  { references = true, everywhere = false }: DiagnosticsSelection = {},
): LintResult[] => {
  const out: LintResult[] = []
  for (const document of bundle.sources.values()) {
    if (document === bundle.entry) continue
    const formatted = document.diagnostics.map(formatAgain)
    appendAll(out, everywhere ? entryDiagnostics(formatted, options) : formatted)
  }
  if (references) appendAll(out, bundle.referenceErrors)
  appendAll(out, entryDiagnostics(bundle.entry.diagnostics, options))
  return out
}

/** spectral-core's `unrecognized-format` warning (`generateDocumentWideResult`). */
export const unrecognizedFormat = (entry: ParsedDocument, formats: readonly Format[]): LintResult => {
  const names = formats.map((format) => format.displayName ?? format.name).join(", ")
  return {
    code: "unrecognized-format",
    message: `The provided document does not match any of the registered formats [${names}]`,
    path: [],
    severity: 1,
    ...(entry.source === null ? {} : { source: entry.source }),
    range: entry.locate([], entry.parser !== "yaml")?.range ?? EMPTY_RANGE,
  }
}
