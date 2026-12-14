// The syntax-tree oracle: yaml-ast-parser 0.0.50's `load` (what `@stoplight/yaml` and Redocly read) against this
// package's `load`, both written out in one canonical form (every node in document order with its kind, positions,
// text, style, anchor, alias target, parent, and every syntax error), so two trees compare as two lists of lines.

import { createRequire } from "node:module"
import { load as loadNew } from "../../../src/parse/spectral-yaml/load.ts"
import { AstNode } from "../../../src/parse/spectral-yaml/node.ts"

const require = createRequire(import.meta.url)
const oldParser = require("@stoplight/yaml-ast-parser") as {
  load: (text: string, options: { ignoreDuplicateKeys: boolean }) => unknown
}

type Any = Record<string, unknown>

/** The fields of a node, read the same way from both trees. */
interface View {
  kind: unknown
  start: unknown
  end: unknown
  scalar: unknown
  key: unknown
  value: unknown
  children: unknown[] | undefined
  anchor: unknown
  ref: unknown
  style: string
  parent: unknown
}

const isObject = (value: unknown): value is Any => typeof value === "object" && value !== null

const oldView = (node: Any): View => ({
  kind: node["kind"],
  start: node["startPosition"],
  end: node["endPosition"],
  scalar: node["kind"] === 0 || node["kind"] === 5 ? node["value"] : undefined,
  key: node["kind"] === 1 ? node["key"] : undefined,
  value: node["kind"] === 1 || node["kind"] === 4 ? node["value"] : undefined,
  children: (node["kind"] === 2 ? node["mappings"] : node["kind"] === 3 ? node["items"] : undefined) as
    | unknown[]
    | undefined,
  anchor: node["anchorId"],
  ref: node["referencesAnchor"],
  style: [
    node["plainScalar"] === true ? "plain" : "",
    node["singleQuoted"] === true ? "single" : "",
    node["doubleQuoted"] === true ? "double" : "",
    "valueObject" in node && node["valueObject"] === null ? "null" : "",
  ].join(""),
  parent: node["parent"],
})

const newView = (node: AstNode): View => ({
  kind: node.kind,
  start: node.start,
  end: node.end,
  scalar: node.kind === 0 || node.kind === 5 ? node.value : undefined,
  key: node.kind === 1 ? node.key : undefined,
  value: node.kind === 1 || node.kind === 4 ? node.value : undefined,
  children: node.kind === 2 || node.kind === 3 ? (node.children ?? undefined) : undefined,
  anchor: node.anchor,
  ref: node.ref,
  style: [
    node.style & 1 ? "plain" : "",
    node.style & 2 ? "single" : "",
    node.style & 4 ? "double" : "",
    node.style & 8 ? "null" : "",
  ].join(""),
  parent: node.parent,
})

/** A value that is not a node of the tree's own kind: what a tag constructed, or a missing slot. */
const foreign = (value: unknown): string => {
  if (value === null) return "null"
  if (value === undefined) return "undefined"
  if (typeof value === "string") return `string ${JSON.stringify(value)}`
  if (Array.isArray(value)) return `array[${value.length}]`
  if (value instanceof RegExp) return `regexp ${String(value)}`
  if (typeof value === "function") return "function"
  return `object{${Object.keys(value)
    .filter(
      (key) =>
        key !== "parent" &&
        key !== "anchorId" &&
        key !== "endPosition" &&
        key !== "end" &&
        key !== "errors" &&
        key !== "comments",
    )
    .join(",")}}`
}

const describe = (node: unknown, view: (node: Any) => View, isNode: (value: unknown) => boolean): string => {
  if (!isNode(node)) return foreign(node)
  const v = view(node as Any)
  return `${String(v.kind)}@${String(v.start)}-${String(v.end)}${v.scalar === undefined ? "" : ` ${JSON.stringify(v.scalar)}`}${v.style === "" ? "" : ` ${v.style}`}`
}

/** The tree in document order, one line per node; alias targets and parents by their line number (or described). */
const canonical = (root: unknown, view: (node: Any) => View, isNode: (value: unknown) => boolean): string[] => {
  const ids = new Map<unknown, number>()
  const order: unknown[] = []
  const stack: unknown[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()
    order.push(node)
    if (!isNode(node)) continue
    ids.set(node, order.length - 1)
    const v = view(node as Any)
    const next: unknown[] = []
    if (v.kind === 1) next.push(v.key, v.value)
    for (const child of v.children ?? []) next.push(child)
    for (let i = next.length - 1; i >= 0; i--) stack.push(next[i])
  }
  const ref = (value: unknown): string =>
    ids.has(value) ? `#${String(ids.get(value))}` : `(${describe(value, view, isNode)})`
  return order.map((node) => {
    if (!isNode(node)) return isObject(node) ? `${foreign(node)} parent ${ref(node["parent"])}` : foreign(node)
    const v = view(node as Any)
    const parts = [describe(node, view, isNode)]
    if (v.anchor !== undefined) parts.push(`&${JSON.stringify(v.anchor)}`)
    if (v.kind === 4) parts.push(`*${String(v.ref)} -> ${ref(v.value)}`)
    parts.push(`parent ${v.parent === null || v.parent === undefined ? String(v.parent) : ref(v.parent)}`)
    return parts.join(" ")
  })
}

/** The outcome of a parse: the canonical tree and errors, or the TypeError it threw. */
export interface Outcome {
  readonly lines: readonly string[]
}

const errorLines = (errors: readonly Any[], read: (error: Any) => unknown[]): string[] =>
  errors.map((error) => JSON.stringify(read(error)))

const isOldNode = (value: unknown): boolean => isObject(value) && "startPosition" in value && !(value instanceof RegExp)

export const oldOutcome = (text: string): Outcome => {
  try {
    const root = oldParser.load(text, { ignoreDuplicateKeys: true }) as Any | undefined
    const errors = (root?.["errors"] ?? []) as Any[]
    return {
      lines: [
        ...canonical(root, oldView, isOldNode),
        "--",
        ...errorLines(errors, (error) => {
          const mark = error["mark"] as Any
          return [error["reason"], error["isWarning"], mark["line"], mark["column"], mark["toLineEnd"] === true]
        }),
      ],
    }
  } catch (error) {
    return { lines: [`throws ${(error as Error).constructor.name}: ${(error as Error).message}`] }
  }
}

export const newOutcome = (text: string): Outcome => {
  try {
    const { root, errors } = loadNew(text)
    return {
      lines: [
        ...canonical(root, newView as unknown as (node: Any) => View, (value) => value instanceof AstNode),
        "--",
        ...errorLines(errors as unknown as Any[], (error) => [
          error["reason"],
          error["isWarning"],
          error["line"],
          error["column"],
          error["toLineEnd"],
        ]),
      ],
    }
  } catch (error) {
    return { lines: [`throws ${(error as Error).constructor.name}: ${(error as Error).message}`] }
  }
}

/** The first difference of two outcomes, or undefined. */
export const firstDifference = (a: Outcome, b: Outcome): string | undefined => {
  const length = Math.max(a.lines.length, b.lines.length)
  for (let i = 0; i < length; i++) {
    if (a.lines[i] !== b.lines[i]) return `line ${i}: old ${String(a.lines[i])} | new ${String(b.lines[i])}`
  }
  return undefined
}
