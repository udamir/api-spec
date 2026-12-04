// `document-schema`'s reference loops (owner decision 2026-12-04, fail-safe): a local `$ref` whose chain of references
// comes back to a reference it is following without reaching a value is skipped by the structure checks (the type
// tree's resolver leaves it unresolved) and reported once, at the reference. Native profile only: Redocly's `struct`
// reports nothing for it.

import { getProp, type JsonPath } from "@fast-lint/core"
import { quote } from "../messages.ts"
import { isRefLoop } from "./document-schema-refs.ts"

/** A `$ref` of the document whose resolution loops: where it is and what it says. */
export interface RefLoop {
  readonly path: JsonPath
  readonly ref: string
}

/** The message of a looping reference. */
export const loopMessage = (ref: string): string => `Reference ${quote(ref)} loops without reaching a value`

/** Every `$ref` of the document whose resolution loops, in document order; each object once. */
export const refLoops = (root: unknown): RefLoop[] => {
  const found: RefLoop[] = []
  const seen = new Set<object>()
  const visit = (value: unknown, path: JsonPath): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
      value.forEach((item: unknown, index) => visit(item, [...path, index]))
      return
    }
    const ref = getProp(value, "$ref")
    if (typeof ref === "string" && isRefLoop(root, value)) found.push({ path: [...path, "$ref"], ref })
    for (const [key, member] of Object.entries(value)) visit(member, [...path, key])
  }
  visit(root, [])
  return found
}
