// JSON documents: native `JSON.parse` for the data and one structural scan (json-scan.ts) for duplicate keys, `$ref`s
// and node offsets; ranges are computed on demand with a line index built on first use (design P5, P6).

import { getPath, itemAt } from "@api-spec/lint-core"
import type { JsonPath, Location, Range } from "@api-spec/lint-core"
import { toParserResult } from "./diagnostics.ts"
import type { RawDiagnostic } from "./diagnostics.ts"
import { JsonTreeIndex } from "./json-locate.ts"
import type { Flavor } from "./json-locate.ts"
import { NODE, scanJson } from "./json-scan.ts"
import type { JsonTree } from "./json-scan.ts"
import type { JsoncNode } from "./jsonc-tree.ts"
import { parseJsonc } from "./jsonc-parse.ts"
import { LineIndex } from "./lines.ts"
import { keysOf } from "./ordered.ts"
import type { TextDocument } from "./types.ts"

/** Spectral's raw duplicate-key diagnostic of each parser. */
const duplicate = (flavor: Flavor, path: JsonPath, range: Range): RawDiagnostic =>
  flavor === "yaml"
    ? { code: "YAMLException", message: "duplicate key", severity: 0, path, range }
    : { code: 20, message: "DuplicateKey", severity: 0, path, range }

export interface TreeInput {
  readonly text: string
  readonly source: string | null
  readonly data: unknown
  readonly tree: JsonTree
  readonly flavor: Flavor
}

/** A document over a scanned tree, with the conventions of `flavor`. */
export const treeDocument = ({ text, source, data, tree, flavor }: TreeInput): TextDocument => {
  const index = new JsonTreeIndex(tree)
  const yaml = flavor === "yaml"
  const lines = new LineIndex(text, !yaml)
  const diagnostics = tree.duplicates.map((id) => {
    const range = lines.range(tree.keyStart(id), tree.keyEnd(id))
    return toParserResult(duplicate(flavor, index.pathOf(id), range), source)
  })
  // yaml-ast-parser ends an empty root collection (`{}`, `[ ]`) after the whitespace that follows it
  const yamlEnd = (id: number): number =>
    id === 0 && tree.kind(id) !== NODE.SCALAR && index.children(id).length === 0 ? text.length : index.yamlEnd(id)
  const rangeOf = (id: number): Range =>
    yaml
      ? lines.range(index.yamlStart(id, lines.lineMapEntry(0)), yamlEnd(id))
      : lines.range(tree.start(id), tree.end(id))
  return {
    source,
    data,
    diagnostics,
    index: { hasRefs: tree.hasRefs },
    parser: flavor,
    nodeCount: tree.size,
    locate(path: JsonPath, closest: boolean): Location | undefined {
      const id = index.find(path, closest, flavor)
      return id === -1 ? undefined : { source, range: rangeOf(id) }
    },
    locateKey(path: JsonPath, closest: boolean): Location | undefined {
      const id = index.find(path, closest, flavor)
      const end = id === -1 ? -1 : tree.keyEnd(id)
      return end === -1 ? undefined : { source, range: lines.range(tree.keyStart(id), end) }
    },
    keyOrder(path: JsonPath): readonly string[] | undefined {
      const id = index.find(path, false, "data")
      return id !== -1 && tree.kind(id) === NODE.OBJECT ? index.keys(id) : undefined
    },
  }
}

/** `JSON.parse`, or `undefined` for text it rejects. */
export const tryJsonParse = (text: string): { value: unknown } | undefined => {
  try {
    return { value: JSON.parse(text) }
  } catch {
    return undefined
  }
}

/** `findNodeAtPath` of `@stoplight/json`. */
const findJsonc = (root: JsoncNode | undefined, path: JsonPath, closest: boolean): JsoncNode | undefined => {
  let node = root
  for (const segment of path) {
    if (node === undefined) return undefined
    const next = jsoncChild(node, segment)
    if (next === undefined) return closest ? node : undefined
    node = next
  }
  return node
}

const jsoncChild = (node: JsoncNode, segment: string | number): JsoncNode | undefined => {
  const number = Number(segment)
  const step = Number.isInteger(number) ? number : segment
  if (typeof step === "string" || node.type !== "array") {
    if (node.type !== "object") return undefined
    const name = String(step)
    const member = node.children.find(
      (child) => child.children.length === 2 && itemAt(child.children, 0).value === name,
    )
    return member === undefined ? undefined : itemAt(member.children, 1)
  }
  return step >= 0 && step < node.children.length ? itemAt(node.children, step) : undefined
}

/** Spectral's `Json` parser on text `JSON.parse` rejects: jsonc-parser's tolerant parse. */
const parseInvalidJson = (text: string, source: string | null): TextDocument => {
  const { tree, diagnostics } = parseJsonc(text)
  const data = tree.data
  return {
    source,
    data,
    diagnostics: diagnostics.map((diagnostic) => toParserResult(diagnostic, source)),
    index: { hasRefs: tree.hasRefs },
    parser: "json",
    nodeCount: tree.size,
    locate(path: JsonPath, closest: boolean): Location | undefined {
      const range = findJsonc(tree.ast, path, closest)?.range
      return range === undefined ? undefined : { source, range }
    },
    locateKey(path: JsonPath, closest: boolean): Location | undefined {
      const parent = findJsonc(tree.ast, path, closest)?.parent
      const range = parent?.type === "property" ? itemAt(parent.children, 0).range : undefined
      return range === undefined ? undefined : { source, range }
    },
    keyOrder: (path: JsonPath) => keysOf(getPath(data, path), tree.orders),
  }
}

/**
 * Parses JSON as Spectral's `Json` parser (`@stoplight/spectral-parsers`) does: what Spectral uses for referenced
 * `.json` files. Invalid JSON is parsed tolerantly with jsonc-parser's diagnostics.
 */
export const parseJson = (text: string, source: string | null): TextDocument => {
  const parsed = tryJsonParse(text)
  return parsed === undefined
    ? parseInvalidJson(text, source)
    : treeDocument({ text, source, data: parsed.value, tree: scanJson(text), flavor: "json" })
}
