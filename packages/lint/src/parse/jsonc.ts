// JSON text that `JSON.parse` rejects, read tolerantly by jsonc-parser: its syntax tree gives the data that could be
// read, the errors with their offsets and the node offsets; every error is a `parser` result.

import { findNodeAtOffset, getNodePath, getNodeValue, parseTree, printParseErrorCode } from "jsonc-parser"
import type { Node, ParseError } from "jsonc-parser"

import type { JsonPath, LineMap, Location, Range, Segment } from "../core/index.ts"
import { duplicateKeyMessage, jsonMessage, parserResults } from "./diagnostics.ts"
import type { ParserProblem } from "./diagnostics.ts"
import { indexOf, keyOf } from "./json-locate.ts"
import { lineMapOf } from "./lines.ts"
import type { TextDocument } from "./types.ts"

/** The value node of the member or item `segment` names, or undefined. */
const childOf = (node: Node, segment: Segment): Node | undefined => {
  const children = node.children ?? []
  if (node.type === "array") {
    const index = indexOf(segment)
    return index === -1 ? undefined : children[index]
  }
  if (node.type !== "object") return undefined
  const key = keyOf(segment)
  let found: Node | undefined
  for (const member of children) {
    if (member.children?.[0]?.value === key && member.children[1] !== undefined) found = member.children[1]
  }
  return found
}

/** The node at `path`; with `closest`, the deepest existing node on it. */
const find = (root: Node | undefined, path: JsonPath, closest: boolean): Node | undefined => {
  let node = root
  for (const segment of path) {
    if (node === undefined) return undefined
    const child = childOf(node, segment)
    if (child === undefined) return closest ? node : undefined
    node = child
  }
  return node
}

/** The key node of the member whose value is `node`, or undefined. */
const keyNodeOf = (node: Node | undefined): Node | undefined =>
  node?.parent?.type === "property" ? node.parent.children?.[0] : undefined

/** The path of the node at an offset (the member, for an offset in a key). */
const pathAt = (root: Node | undefined, offset: number): JsonPath => {
  const node = root === undefined ? undefined : findNodeAtOffset(root, offset)
  return node === undefined ? [] : getNodePath(node)
}

/** Keys written twice in an object of the tree. */
const duplicateKeys = (root: Node | undefined, lines: LineMap, out: ParserProblem[]): void => {
  const nodes = root === undefined ? [] : [root]
  for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) {
    const children = node.children ?? []
    const seen = new Set<string>()
    for (const child of children) {
      nodes.push(child)
      if (node.type !== "object") continue
      // a member is a property node: its key's string node, then its value
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- jsonc-parser builds every property with its key
      const key = (child.children as Node[])[0] as Node
      const name = String(key.value)
      if (seen.has(name)) {
        const path = [...getNodePath(node), name]
        const [start, end] = [key.offset, key.offset + key.length]
        out.push({ message: duplicateKeyMessage(name), severity: 0, path, start, end, range: lines.range(start, end) })
      }
      seen.add(name)
    }
  }
}

const rangeOf = (lines: LineMap, node: Node): Range => lines.range(node.offset, node.offset + node.length)

/** Reads JSON tolerantly: whatever data can be read, with every syntax error and repeated key as a `parser` result. */
export const parseTolerantJson = (text: string, source: string | null): TextDocument => {
  const errors: ParseError[] = []
  const root = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false }) as Node | undefined
  const lines = lineMapOf(text)
  const problems: ParserProblem[] = errors.map((error) => ({
    message: jsonMessage(printParseErrorCode(error.error)),
    severity: 0,
    path: pathAt(root, error.offset),
    start: error.offset,
    end: error.offset + error.length,
    range: lines.range(error.offset, error.offset + error.length),
  }))
  duplicateKeys(root, lines, problems)
  return {
    source,
    data: root === undefined ? null : (getNodeValue(root) as unknown),
    diagnostics: parserResults(problems, source),
    index: { hasRefs: text.includes("$ref") || text.includes("\\u0024") },
    locate(path: JsonPath, closest: boolean): Location | undefined {
      const node = find(root, path, closest)
      return node === undefined ? undefined : { source, range: rangeOf(lines, node) }
    },
    locateKey(path: JsonPath, closest: boolean): Location | undefined {
      const key = keyNodeOf(find(root, path, closest))
      return key === undefined ? undefined : { source, range: rangeOf(lines, key) }
    },
  }
}
