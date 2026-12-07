// The `@stoplight/spectral-parsers` facade: `Yaml` and `Json` parsers and `parseYaml` / `parseJson` over
// `@api-spec/lint-adapters` (Spectral-identical data, diagnostics and ranges). The parser result has Spectral's `data`
// and `diagnostics`; locations come from the adapters' document, not from an AST.

import {
  parseJson as parseJsonDocument,
  parseYaml as parseYamlDocument,
  type TextDocument,
} from "@api-spec/lint-adapters"
import type { JsonPath, LintResult, Range } from "@api-spec/lint-core"

/** What `parse` returns: the data and the parser diagnostics. */
export interface ParserResult {
  readonly data: unknown
  readonly diagnostics: readonly LintResult[]
}

/** A parser of the facade (spectral-parsers' `IParser` shape). */
export interface Parser {
  parse(input: string): ParserResult
  getLocationForJsonPath(result: ParserResult, path: JsonPath, closest?: boolean): { readonly range: Range } | undefined
  trapAccess<T extends object>(target: T): T
}

const documents = new WeakMap<ParserResult, TextDocument>()

const parsed = (document: TextDocument): ParserResult => {
  const result: ParserResult = { data: document.data, diagnostics: document.diagnostics }
  documents.set(result, document)
  return result
}

/** spectral-parsers `parseYaml`. */
export const parseYaml = (input: string): ParserResult => parsed(parseYamlDocument(input, null))

/** spectral-parsers `parseJson`. */
export const parseJson = (input: string): ParserResult => parsed(parseJsonDocument(input, null))

const locate = (result: ParserResult, path: JsonPath, closest: boolean): { readonly range: Range } | undefined => {
  const location = documents.get(result)?.locate(path, closest)
  return location === undefined ? undefined : { range: location.range }
}

/** Objects keep their key order already (`@api-spec/lint-adapters` builds them in source order). */
const trapAccess = <T extends object>(target: T): T => target

/** spectral-parsers `Yaml`: YAML text with Spectral-identical data, diagnostics and ranges. */
export const Yaml: Parser = {
  parse: parseYaml,
  // Spectral's Yaml parser ignores `closest`
  getLocationForJsonPath: (result, path) => locate(result, path, false),
  trapAccess,
}

/** spectral-parsers `Json`: JSON text with Spectral-identical data, diagnostics and ranges. */
export const Json: Parser = {
  parse: parseJson,
  getLocationForJsonPath: (result, path, closest = false) => locate(result, path, closest),
  trapAccess,
}

/** The members of `@stoplight/spectral-parsers` the facade provides. */
export const spectralParsers = { Yaml, Json, parseYaml, parseJson }
