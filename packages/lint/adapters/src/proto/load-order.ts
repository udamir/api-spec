// The order in which protoapi loads the files of a build, which is the order of its `files` and of the elements it
// emits: each entry after everything it imports, depth first, imports in the order written, entries in order. A file
// that emits nothing (a bundled file whose declarations are not referenced) is not in the document but is still part
// of the order, so its imports are read from its text.

import { getArray, getObject } from "@api-spec/lint-core"
import type { JsonObject } from "@api-spec/lint-core"

/** The import paths of a `.proto` text, in order; undefined when the file is not part of the build. */
export type ImportsOf = (file: string) => readonly string[] | undefined

/** Imports from a document's `files` section, else from `fallback`. */
export const documentImports = (document: JsonObject, fallback: ImportsOf): ImportsOf => {
  const files = getObject(document, "files")
  return (file) => {
    const listed = getObject(files, file)
    if (listed === undefined) return fallback(file)
    return (getArray(listed, "imports") ?? []).filter((item): item is string => typeof item === "string")
  }
}

interface Frame {
  readonly file: string
  readonly imports: readonly string[]
  next: number
}

/** Every file of the build reachable from `entries`, each after its imports (depth first). */
export const loadOrder = (entries: readonly string[], importsOf: ImportsOf): string[] => {
  const order: string[] = []
  const seen = new Set<string>()
  const stack: Frame[] = []
  const enter = (file: string): void => {
    if (seen.has(file)) return
    seen.add(file)
    const imports = importsOf(file)
    if (imports !== undefined) stack.push({ file, imports, next: 0 })
  }
  for (const entry of entries) {
    enter(entry)
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const next = top.imports[top.next++]
      if (next !== undefined) {
        enter(next)
      } else {
        stack.pop()
        order.push(top.file)
      }
    }
  }
  return order
}

/** The orders of several builds over consecutive runs of entries as one order (each file where it is first seen). */
export const joinOrders = (orders: readonly (readonly string[])[]): string[] => [...new Set(orders.flat())]
