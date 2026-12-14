// The adapters' YAML path over @stoplight/yaml-ast-parser as of e0d0fb4 (before the loader of
// `src/parse/spectral-yaml/`): the oracle of the differential tests of the new parser (test code only).

// YAML documents as Spectral's `Yaml` parser (`@stoplight/spectral-parsers` → `@stoplight/yaml` `parseWithPointers`
// with `mergeKeys` and duplicate keys reported) produces them. JSON text takes a fast path with identical results.

import { getPath } from "../../../src/core/index.ts"
import type { JsonPath, Location } from "../../../src/core/index.ts"
import { load } from "@stoplight/yaml-ast-parser"
import { toParserResult } from "../../../src/parse/diagnostics.ts"
import type { RawDiagnostic } from "../../../src/parse/diagnostics.ts"
import { treeDocument, tryJsonParse } from "../../../src/parse/json.ts"
import { scanJson } from "../../../src/parse/json-scan.ts"
import { LineIndex } from "../../../src/parse/lines.ts"
import { keysOf } from "../../../src/parse/ordered.ts"
import type { TextDocument } from "../../../src/parse/types.ts"
import type { YNode } from "./yaml-ast.ts"
import { yamlErrors } from "./yaml-errors.ts"
import { YamlLocator } from "./yaml-locate.ts"
import { YamlWalker } from "./yaml-walk.ts"

/**
 * JSON text gives the same data, diagnostics and ranges through `JSON.parse` and a scan as through the YAML parser,
 * except with tabs (the YAML parser warns about them) or a `<<` key (a YAML merge key); those take the YAML path.
 */
const parseJsonAsYaml = (text: string, source: string | null): TextDocument | undefined => {
  if (!/^[ \n\r]*[[{]/.test(text) || text.includes("\t")) return undefined
  const parsed = tryJsonParse(text)
  if (parsed === undefined) return undefined
  const tree = scanJson(text)
  return tree.hasMergeKey ? undefined : treeDocument({ text, source, data: parsed.value, tree, flavor: "yaml" })
}

const sortByLine = (diagnostics: RawDiagnostic[]): RawDiagnostic[] =>
  diagnostics.sort((a, b) => a.range.start.line - b.range.start.line)

/**
 * yaml-ast-parser loops forever on a `\x`, `\u` or `\U` escape whose hex digits would run past the end of the text
 * (Spectral hangs on `a: "\uZ"`); padding the text with line breaks lets it report the escape instead (review R-11).
 */
const HEX_ESCAPE_AT_END = /\\[xuU]/
const loadable = (text: string): string => (HEX_ESCAPE_AT_END.test(text.slice(-32)) ? `${text}${"\n".repeat(9)}` : text)

const parseYamlText = (text: string, source: string | null): TextDocument => {
  const root: YNode | undefined = load(loadable(text), { ignoreDuplicateKeys: true })
  const lines = new LineIndex(text)
  const walker = new YamlWalker()
  const data = root === undefined ? undefined : walker.value(root, undefined)
  const raw: RawDiagnostic[] = walker.diagnostics.map(({ start, end, ...rest }) => ({
    ...rest,
    range: lines.range(start, end),
  }))
  for (const error of yamlErrors(root?.errors ?? [], lines)) raw.push(error)
  const locator = new YamlLocator(root, lines)
  return {
    source,
    data,
    diagnostics: sortByLine(raw).map((diagnostic) => toParserResult(diagnostic, source)),
    index: { hasRefs: walker.hasRefs },
    parser: "yaml",
    nodeCount: walker.size,
    locate(path: JsonPath, closest: boolean): Location | undefined {
      const range = locator.range(path, closest)
      return range === undefined ? undefined : { source, range }
    },
    locateKey(path: JsonPath, closest: boolean): Location | undefined {
      const range = locator.keyRange(path, closest)
      return range === undefined ? undefined : { source, range }
    },
    keyOrder: (path: JsonPath) => keysOf(getPath(data, path), walker.orders),
  }
}

/**
 * Parses YAML (or JSON) as Spectral's `Yaml` parser does: what Spectral's CLI uses for every linted file. Aliases are
 * expanded once per anchor and share their value (see README, alias bombs).
 */
export const parseYaml = (text: string, source: string | null): TextDocument =>
  parseJsonAsYaml(text, source) ?? parseYamlText(text, source)
