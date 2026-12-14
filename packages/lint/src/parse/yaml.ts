// YAML documents as Spectral's `Yaml` parser (`@stoplight/spectral-parsers` → `@stoplight/yaml` `parseWithPointers`
// with `mergeKeys` and duplicate keys reported) produces them. JSON text takes a fast path with identical results.

import { getPath } from "../core/index.ts"
import type { JsonPath, Location } from "../core/index.ts"
import { parse } from "./spectral-yaml/index.ts"
import { toParserResult } from "./diagnostics.ts"
import type { RawDiagnostic } from "./diagnostics.ts"
import { treeDocument, tryJsonParse } from "./json.ts"
import { scanJson } from "./json-scan.ts"
import { LineIndex } from "./lines.ts"
import type { TextDocument } from "./types.ts"
import { yamlErrors } from "./yaml-errors.ts"

/**
 * JSON text gives the same data, diagnostics and ranges through `JSON.parse` and a scan as through the YAML parser,
 * except with tabs (the YAML parser warns about them) or a `<<` key (a YAML merge key); those take the YAML path, and
 * so does JSON nested deeper than the scan's recursion reaches (the YAML parser has no depth limit, D-178).
 */
const parseJsonAsYaml = (text: string, source: string | null): TextDocument | undefined => {
  if (!/^[ \n\r]*[[{]/.test(text) || text.includes("\t")) return undefined
  const parsed = tryJsonParse(text)
  if (parsed === undefined) return undefined
  const tree = scanned(text)
  if (tree === undefined || tree.hasMergeKey) return undefined
  checkDepth(tree.depth)
  return treeDocument({ text, source, data: parsed.value, tree, flavor: "yaml" })
}

/**
 * The deepest nesting of maps and sequences a document read through Spectral's `Yaml` parser may have (D-183). Reading
 * has no depth limit, but what the rules make of a deep document does: a result's path is as long as its depth, so
 * results on every level take memory quadratic in the depth (vacuum's OWASP rules on a `oneOf` chain: 1,250 levels
 * 0.6 s, 2,500 levels 2.1 s and 1.4 GB, 5,000 levels beyond a 4 GB heap).
 */
export const MAX_DEPTH = 2_000

/** A document nested deeper than `MAX_DEPTH` (a RangeError: the library reports `document-too-deep`). */
export class DocumentTooDeepError extends RangeError {
  /** How deep the document nests maps and sequences. */
  readonly depth: number

  constructor(depth: number) {
    super(`Document is nested too deeply: ${depth} levels, more than ${MAX_DEPTH}`)
    this.name = "DocumentTooDeepError"
    this.depth = depth
  }
}

const checkDepth = (depth: number): void => {
  if (depth > MAX_DEPTH) throw new DocumentTooDeepError(depth)
}

/** The structural scan, or undefined when the text nests deeper than its recursion reaches. */
const scanned = (text: string): ReturnType<typeof scanJson> | undefined => {
  try {
    return scanJson(text)
  } catch (error) {
    // the scan reads text JSON.parse accepted: only its recursion throws (a RangeError)
    /* v8 ignore next */
    if (!(error instanceof RangeError)) throw error
    return undefined
  }
}

const sortByLine = (diagnostics: RawDiagnostic[]): RawDiagnostic[] =>
  diagnostics.sort((a, b) => a.range.start.line - b.range.start.line)

/**
 * yaml-ast-parser loops forever on a `\x`, `\u` or `\U` escape whose hex digits would run past the end of the text
 * (Spectral hangs on `a: "\uZ"`); the text was padded with line breaks so that it reported the escape instead
 * (review R-11). The loader (`spectral-yaml/`) ends there without padding; the padding stays so that such texts keep their
 * diagnostics (D-178).
 */
const HEX_ESCAPE_AT_END = /\\[xuU]/
const loadable = (text: string): string => (HEX_ESCAPE_AT_END.test(text.slice(-32)) ? `${text}${"\n".repeat(9)}` : text)

const parseYamlText = (text: string, source: string | null): TextDocument => {
  const parsed = parse(loadable(text))
  checkDepth(parsed.depth)
  const lines = new LineIndex(text)
  const data = parsed.data
  const raw: RawDiagnostic[] = parsed.diagnostics.map(({ start, end, ...rest }) => ({
    ...rest,
    range: lines.range(start, end),
  }))
  for (const error of yamlErrors(parsed.errors, lines)) raw.push(error)
  return {
    source,
    data,
    diagnostics: sortByLine(raw).map((diagnostic) => toParserResult(diagnostic, source)),
    index: { hasRefs: parsed.hasRefs },
    parser: "yaml",
    nodeCount: parsed.size,
    locate(path: JsonPath, closest: boolean): Location | undefined {
      const span = parsed.locate(path, closest)
      return span === undefined ? undefined : { source, range: lines.range(span.start, span.end) }
    },
    locateKey(path: JsonPath, closest: boolean): Location | undefined {
      const span = parsed.locateKey(path, closest)
      return span === undefined ? undefined : { source, range: lines.range(span.start, span.end) }
    },
    keyOrder: (path: JsonPath) => parsed.keys(getPath(data, path)),
  }
}

/**
 * Parses YAML (or JSON) as Spectral's `Yaml` parser does: what Spectral's CLI uses for every linted file. Aliases are
 * expanded once per anchor and share their value (see README, alias bombs).
 */
export const parseYaml = (text: string, source: string | null): TextDocument =>
  parseJsonAsYaml(text, source) ?? parseYamlText(text, source)
