// `buildJsonPath` of `@stoplight/yaml`: the path of a node from its parents. The original prepends each segment
// (`unshift`, quadratic in the depth) and finds a sequence item with `indexOf` (quadratic for many diagnostics in a
// long sequence); here the segments are pushed in reverse and reversed once, and the item index of a long sequence
// comes from an index built once per sequence.

import { AstNode, KIND } from "./node.ts"
import type { YamlNode } from "./node.ts"

/** Item → first index, for sequences longer than a linear search should scan. */
const indexes = new WeakMap<YamlNode, Map<unknown, number>>()
const LINEAR = 32

const indexOfItem = (sequence: AstNode, item: unknown): number => {
  const items = sequence.children
  if (items.length <= LINEAR) return items.indexOf(item)
  let index = indexes.get(sequence)
  if (index === undefined) {
    index = new Map()
    for (let i = 0; i < items.length; i++) if (!index.has(items[i])) index.set(items[i], i)
    indexes.set(sequence, index)
  }
  // an item is always in its sequence
  /* v8 ignore next */
  return index.get(item) ?? -1
}

const isNode = (value: unknown): value is YamlNode => typeof value === "object" && value !== null

/** The segments in reverse: the last one is the path's first. */
type Reversed = (string | number)[]

/**
 * `path[0] = segment`, for a path started at a scalar value or item. Paths here start at mapping keys, so the
 * original's case does not occur.
 */
/* v8 ignore next 3 */
const setFirst = (reversed: Reversed, segment: string | number): void => {
  reversed[reversed.length - 1] = segment
}

/** True when the path so far starts with the text of this mapping's value (the path started at that value). */
const startsAtValue = (value: unknown, reversed: Reversed): boolean =>
  reversed.length > 0 && isNode(value) && value.value === reversed[reversed.length - 1]

const mappingStep = (node: YamlNode, previous: unknown, reversed: Reversed): void => {
  if (previous === node.key) return
  // `nodeOf(node.key)?.value`: a key is a node (or an object a tag constructed, without a value)
  const key = String(Reflect.get(Object(node.key), "value"))
  /* v8 ignore next */
  if (startsAtValue(node.value, reversed)) setFirst(reversed, key)
  else reversed.push(key)
}

const sequenceStep = (node: AstNode, previous: YamlNode, reversed: Reversed): void => {
  const index = indexOfItem(node, previous)
  // the start of a path is a mapping key, which is never a sequence item: a scalar is not seen here
  /* v8 ignore next */
  if (previous.kind === KIND.SCALAR) setFirst(reversed, index)
  else if (index !== -1) reversed.push(index)
}

/** One node of the path's way up (a value a tag constructed has no kind and adds nothing). */
const step = (node: YamlNode, previous: YamlNode, reversed: Reversed): void => {
  if (!(node instanceof AstNode)) return
  if (node.kind === KIND.SCALAR) reversed.push(String(node.value))
  else if (node.kind === KIND.MAPPING) mappingStep(node, previous, reversed)
  else if (node.kind === KIND.SEQ) sequenceStep(node, previous, reversed)
}

/** `buildJsonPath(node)`. */
export const jsonPathOf = (start: YamlNode): (string | number)[] => {
  const reversed: Reversed = []
  let previous: YamlNode = start
  for (let node: YamlNode | null | undefined = start; node !== null; node = node.parent) {
    // a constructed value outside a tree has no parent member (yaml-ast-parser then reads `kind` of undefined)
    /* v8 ignore next */
    if (node === undefined) throw new TypeError("Cannot read properties of undefined (reading 'kind')")
    step(node, previous, reversed)
    previous = node
  }
  return reversed.toReversed()
}
