// The nesting limit of linted documents. Reading has no depth limit, but the rules' results on every level of a deep
// document take memory quadratic in its depth, so a document nested deeper than `MAX_DEPTH` is refused and the
// library reports one `document-too-deep` result for it.

import { isObjectLike, itemAt } from "../core/index.ts"

/** The deepest nesting of mappings and sequences a linted document may have (the root collection is level 1). */
export const MAX_DEPTH = 2_000

/** A document nested deeper than `MAX_DEPTH` (a RangeError: the library reports `document-too-deep`). */
export class DocumentTooDeepError extends RangeError {
  /** How deep the document nests mappings and sequences: `Infinity` for an alias that contains itself. */
  readonly depth: number

  constructor(depth: number) {
    super(
      Number.isFinite(depth)
        ? `Document is nested too deeply: ${depth} levels, more than ${MAX_DEPTH}`
        : "Document is nested too deeply: an alias contains itself",
    )
    this.name = "DocumentTooDeepError"
    this.depth = depth
  }
}

/** Throws `DocumentTooDeepError` for a depth above `MAX_DEPTH`. */
export const checkDepth = (depth: number): void => {
  if (depth > MAX_DEPTH) throw new DocumentTooDeepError(depth)
}

/** The members or items of a collection. */
const itemsOf = (value: object): readonly unknown[] => (Array.isArray(value) ? value : Object.values(value))

/** How deep a value nests collections, read as a tree (no value is reached twice). */
const treeDepth = (root: object): number => {
  let deepest = 0
  const values: object[] = [root]
  const depths: number[] = [1]
  while (values.length > 0) {
    const top = values.length - 1
    const value = itemAt(values, top)
    const depth = itemAt(depths, top)
    values.length = top
    depths.length = top
    if (depth > deepest) deepest = depth
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- members of an object or items of an array
    const items = value as Readonly<Record<string, unknown>>
    for (const key in items) {
      const item = items[key]
      if (!isObjectLike(item)) continue
      values.push(item)
      depths.push(depth + 1)
    }
  }
  return deepest
}

/** A collection being measured: its items, the next one to read, and the deepest item so far. */
interface Frame {
  readonly value: object
  readonly items: readonly unknown[]
  next: number
  deepest: number
}

const OPEN = -1

/**
 * How deep a value nests collections when values may be shared (YAML aliases): each collection is measured once, so
 * an alias bomb takes time linear in its text; a collection that contains itself is infinitely deep.
 */
const sharedDepth = (root: object): number => {
  const known = new Map<object, number>()
  const open = (value: object): Frame => {
    known.set(value, OPEN)
    return { value, items: itemsOf(value), next: 0, deepest: 0 }
  }
  const frames: Frame[] = [open(root)]
  let depth = 0
  for (let top = frames.at(-1); top !== undefined; top = frames.at(-1)) {
    if (top.next < top.items.length) {
      const item = top.items[top.next++]
      if (!isObjectLike(item)) continue
      const measured = known.get(item)
      if (measured === OPEN) return Infinity
      if (measured === undefined) frames.push(open(item))
      else if (measured > top.deepest) top.deepest = measured
      continue
    }
    frames.pop()
    depth = top.deepest + 1
    known.set(top.value, depth)
    const parent = frames.at(-1)
    if (parent !== undefined && depth > parent.deepest) parent.deepest = depth
  }
  return depth
}

/** How deep `data` nests collections; `shared` when a value may be reached twice (aliases). */
export const dataDepth = (data: unknown, shared: boolean): number => {
  if (!isObjectLike(data)) return 0
  return shared ? sharedDepth(data) : treeDepth(data)
}
