// JSON documents: native `JSON.parse` for the data and one structural scan (json-scan.ts) for repeated keys, `$ref`s,
// the nesting depth and node offsets; ranges are computed on demand with a line index built on first use. Text that
// `JSON.parse` rejects is read tolerantly (jsonc.ts).

import { itemAt } from "../core/index.ts"
import type { JsonPath, Location } from "../core/index.ts"
import { checkDepth, dataDepth, DocumentTooDeepError } from "./depth.ts"
import { duplicateKeyMessage, parserResults } from "./diagnostics.ts"
import { JsonTreeIndex } from "./json-locate.ts"
import { scanJson, type JsonTree } from "./json-scan.ts"
import { parseTolerantJson } from "./jsonc.ts"
import { lineMapOf } from "./lines.ts"
import type { TextDocument } from "./types.ts"

/** `JSON.parse`, or `undefined` for text it rejects. */
export const tryJsonParse = (text: string): { value: unknown } | undefined => {
  try {
    return { value: JSON.parse(text) }
  } catch {
    return undefined
  }
}

/**
 * The scan of a valid JSON text. The scan recurses, so only a text nested far deeper than `MAX_DEPTH` can stop it (at
 * the stack limit): that text is refused by its depth.
 */
const scanned = (text: string, data: unknown): JsonTree => {
  try {
    return scanJson(text)
  } catch {
    throw new DocumentTooDeepError(dataDepth(data, false))
  }
}

/**
 * The document of a text `JSON.parse` accepted, with its value. Throws `DocumentTooDeepError` when it nests deeper
 * than `MAX_DEPTH`.
 */
export const validJsonDocument = (text: string, source: string | null, data: unknown): TextDocument => {
  const tree = scanned(text, data)
  checkDepth(tree.depth)
  const index = new JsonTreeIndex(tree)
  const lines = lineMapOf(text)
  const problems = tree.duplicates.map((id) => ({
    message: duplicateKeyMessage(itemAt(tree.key, id)),
    severity: 0 as const,
    path: index.pathOf(id),
    start: tree.keyStart(id),
    end: tree.keyEnd(id),
    range: lines.range(tree.keyStart(id), tree.keyEnd(id)),
  }))
  return {
    source,
    data,
    diagnostics: parserResults(problems, source),
    index: { hasRefs: tree.hasRefs },
    locate(path: JsonPath, closest: boolean): Location | undefined {
      const id = index.find(path, closest)
      return id === -1 ? undefined : { source, range: lines.range(tree.start(id), tree.end(id)) }
    },
    locateKey(path: JsonPath, closest: boolean): Location | undefined {
      const id = index.find(path, closest)
      const end = id === -1 ? -1 : tree.keyEnd(id)
      return end === -1 ? undefined : { source, range: lines.range(tree.keyStart(id), end) }
    },
  }
}

/**
 * Parses JSON (RFC 8259). A key written twice in an object is an error and its last value is read, as `JSON.parse`
 * reads it. Text `JSON.parse` rejects is read tolerantly, with its syntax errors. Throws `DocumentTooDeepError` for
 * JSON nested deeper than `MAX_DEPTH`.
 */
export const parseJson = (text: string, source: string | null): TextDocument => {
  const parsed = tryJsonParse(text)
  if (parsed !== undefined) return validJsonDocument(text, source, parsed.value)
  const document = parseTolerantJson(text, source)
  checkDepth(dataDepth(document.data, false))
  return document
}
