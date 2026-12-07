// Positions as Redocly CLI 2.87.0 prints them (`format/codeframes.ts` `getLineColLocation`): the text parsed with
// yaml-ast-parser (JSON too; here `@api-spec/yaml`, which gives its tree), the node of a pointer found as
// `getAstNodeByPointer` finds it (the deepest existing node; with `reportOnKey` the key of its mapping), and its start
// and end offsets as 1-based lines and columns.

import { itemAt, type JsonPath } from "@api-spec/lint-core"
import { KIND, load, type YamlNode } from "@api-spec/yaml/spectral"

const nodeOf = (value: unknown): YamlNode | undefined =>
  typeof value === "object" && value !== null ? value : undefined

/** A 1-based line and column. */
export interface LineCol {
  readonly line: number
  readonly col: number
}

/** Redocly's position of a path in one source (`onKey`: Redocly's `reportOnKey`). */
export type RedoclyLocate = (path: JsonPath, onKey: boolean) => { readonly start: LineCol; readonly end: LineCol }

/** Redocly's `unescapePointerFragment` after its pointer escaping: a segment percent-decoded when it decodes. */
const segmentOf = (segment: string | number): string => {
  const text = String(segment)
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const child = (node: YamlNode, key: string): { node: YamlNode; stop: boolean } | undefined => {
  if (node.kind === KIND.MAP) {
    // a map always has its mappings; an entry yaml-ast-parser could not build is null
    /* v8 ignore next */
    const mapping = (node.children ?? []).map(nodeOf).find((item) => nodeOf(item?.key)?.value === key)
    if (mapping === undefined) return undefined
    const value = nodeOf(mapping.value)
    return value === undefined ? { node: mapping, stop: true } : { node: value, stop: false }
  }
  if (node.kind !== KIND.SEQ) return { node, stop: false }
  const item = nodeOf(node.children?.[Number.parseInt(key, 10)])
  return item === undefined ? undefined : { node: item, stop: false }
}

/** Redocly's `getAstNodeByPointer`. */
const nodeAt = (root: YamlNode, path: JsonPath, onKey: boolean): YamlNode => {
  let current = root
  for (const segment of path.map(segmentOf).filter((key) => key !== "")) {
    const next = child(current, segment)
    if (next === undefined) break
    current = next.node
    if (next.stop) break
  }
  const parent = current.parent
  if (!onKey || parent === null) return current
  // a constructed root (`!!js/regexp`) has no parent member: Redocly reads `kind` of undefined there
  if (parent === undefined) throw new TypeError("Cannot read properties of undefined (reading 'kind')")
  // a mapping always has its key
  /* v8 ignore next */
  return parent.kind === KIND.MAPPING ? (nodeOf(parent.key) ?? current) : current
}

const lineStartsOf = (text: string): number[] => {
  const starts = [0]
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) starts.push(index + 1)
  return starts
}

/** Redocly's `offsetToLoc`: a `\r` right after a line break is not a column. */
const locOf = (text: string, starts: readonly number[], offset: number): LineCol => {
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = Math.floor((low + high + 1) / 2)
    if (itemAt(starts, middle) <= offset) low = middle
    else high = middle - 1
  }
  const lineStart = itemAt(starts, low)
  const skipped = low > 0 && text[lineStart] === "\r" && offset > lineStart ? 1 : 0
  return { line: low + 1, col: offset - lineStart + 1 - skipped }
}

const FIRST = { start: { line: 1, col: 1 }, end: { line: 1, col: 1 } }

/** Redocly's positions in `text` (a YAML or JSON document). */
export const redoclyLocator = (text: string): RedoclyLocate => {
  const root = nodeOf(load(text).root)
  const starts = lineStartsOf(text)
  return (path, onKey) => {
    const node = root === undefined ? undefined : nodeAt(root, path, onKey)
    const start = node?.start ?? 1
    const end = node?.end ?? 1
    if (start === end) return FIRST
    const last = locOf(text, starts, end - 1)
    return { start: locOf(text, starts, start), end: { line: last.line, col: last.col + 1 } }
  }
}
