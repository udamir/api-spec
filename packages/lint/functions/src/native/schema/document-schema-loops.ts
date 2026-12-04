// `document-schema`'s reference loops (owner decision 2026-12-04, fail-safe): a local `$ref` whose chain of references
// comes back to a reference it is following without reaching a value is skipped by the structure checks (the type
// tree's resolver leaves it unresolved) and reported once, at the reference. Native profile only: Redocly's `struct`
// reports nothing for it.

import { getProp, itemAt, type JsonPath } from "@fast-lint/core"
import { quote } from "../messages.ts"
import { isRefLoop } from "./document-schema-refs.ts"

/** A `$ref` of the document whose resolution loops: where it is and what it says. */
export interface RefLoop {
  readonly path: JsonPath
  readonly ref: string
}

/** The message of a looping reference. */
export const loopMessage = (ref: string): string => `Reference ${quote(ref)} loops without reaching a value`

/** Every `$ref` of the document whose resolution loops, in document order; each object once (an explicit stack). */
export const refLoops = (root: unknown): RefLoop[] => {
  const found: RefLoop[] = []
  const seen = new Set<object>()
  const stack: [unknown, JsonPath][] = [[root, []]]
  for (let top = stack.pop(); top !== undefined; top = stack.pop()) {
    const [value, path] = top
    if (typeof value !== "object" || value === null || seen.has(value)) continue
    seen.add(value)
    const ref = Array.isArray(value) ? undefined : getProp(value, "$ref")
    if (typeof ref === "string" && isRefLoop(root, value)) found.push({ path: [...path, "$ref"], ref })
    const keys: readonly (string | number)[] = Array.isArray(value) ? value.map((_, i) => i) : Object.keys(value)
    for (let i = keys.length - 1; i >= 0; i--) {
      const key = itemAt(keys, i)
      stack.push([Reflect.get(value, key), [...path, key]])
    }
  }
  return found
}
