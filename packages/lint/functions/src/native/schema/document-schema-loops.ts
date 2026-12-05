// `document-schema`'s reference loops (owner decision 2026-12-04, fail-safe): a local `$ref` whose chain of references
// comes back to a reference it is following without reaching a value is skipped by the structure checks (the type
// tree's resolver leaves it unresolved) and reported once, at the reference. Native profile only: Redocly's `struct`
// reports nothing for it.

import { getProp, itemAt, type JsonPath, type Segment } from "@aspec/lint-core"
import { quote } from "../messages.ts"
import { isRefLoop } from "./document-schema-refs.ts"

/** A `$ref` of the document whose resolution loops: where it is and what it says. */
export interface RefLoop {
  readonly path: JsonPath
  readonly ref: string
}

/** The message of a looping reference. */
export const loopMessage = (ref: string): string => `Reference ${quote(ref)} loops without reaching a value`

/** The objects still to visit, with their depth and key, side by side (no entry object per node). */
class Stack {
  readonly values: object[] = []
  readonly depths: number[] = []
  readonly keys: Segment[] = []
  size = 0

  /** Pushes `value` when it is an object (primitives lead nowhere). */
  push(value: unknown, depth: number, key: Segment): void {
    if (typeof value !== "object" || value === null) return
    this.values[this.size] = value
    this.depths[this.size] = depth
    this.keys[this.size] = key
    this.size++
  }

  /** Pushes the items of a list, last first (the first is visited first). */
  pushItems(list: readonly unknown[], depth: number): void {
    for (let index = list.length - 1; index >= 0; index--) this.push(list[index], depth, index)
  }

  /** Pushes the members of an object, last first. */
  pushMembers(value: object, depth: number): void {
    const names = Object.keys(value)
    for (let index = names.length - 1; index >= 0; index--) {
      const key = itemAt(names, index)
      this.push(Reflect.get(value, key), depth, key)
    }
  }
}

/**
 * Every `$ref` of the document whose resolution loops, in document order; each object once. One path array is kept
 * up to date for the object being visited: nothing is allocated per node, a path is copied only for a loop found.
 * The loops over a node's children are the stack's methods, so this loop has no inner loop (an outer loop entered
 * through on-stack replacement at an inner one deoptimized at every exit of the inner loop: 7,156 times in 3 rounds).
 */
export const refLoops = (root: unknown): RefLoop[] => {
  const found: RefLoop[] = []
  const seen = new Set<object>()
  const path: Segment[] = []
  const stack = new Stack()
  stack.push(root, 0, "")
  while (stack.size > 0) {
    const at = --stack.size
    const value = itemAt(stack.values, at)
    if (seen.has(value)) continue
    seen.add(value)
    const depth = itemAt(stack.depths, at)
    // entries deeper than the parent belong to subtrees already left; the root has no key
    path.length = Math.max(depth - 1, 0)
    if (depth > 0) path.push(itemAt(stack.keys, at))
    if (Array.isArray(value)) {
      stack.pushItems(value, depth + 1)
      continue
    }
    const ref = getProp(value, "$ref")
    if (typeof ref === "string" && isRefLoop(root, value)) found.push({ path: [...path, "$ref"], ref })
    stack.pushMembers(value, depth + 1)
  }
  return found
}
