// The readers a written text must be read back by with the same value: yaml 2.9.1 (YAML 1.2 core and YAML 1.1) and
// js-yaml 4.3.2, test-only devDependencies (D-181).

import { createRequire } from "node:module"
import { parse } from "yaml"

const require = createRequire(import.meta.url)
const { load } = require("js-yaml") as {
  readonly load: (text: string) => unknown
  readonly dump: (value: unknown, options?: object) => string
}

export interface Reader {
  readonly name: string
  readonly read: (text: string) => unknown
}

export const READERS: readonly Reader[] = [
  { name: "yaml 1.2", read: (text) => parse(text, { maxAliasCount: -1 }) as unknown },
  { name: "yaml 1.1", read: (text) => parse(text, { version: "1.1", maxAliasCount: -1 }) as unknown },
  { name: "js-yaml", read: (text) => load(text) },
]

/** Deep equality: Object.is for scalars (-0, NaN), the same own keys, arrays against arrays. */
export const same = (a: unknown, b: unknown): boolean => {
  if (typeof a !== "object" || a === null || typeof b !== "object" || b === null) return Object.is(a, b)
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  return keys.every((key) => Object.hasOwn(right, key) && same(left[key], right[key]))
}

/** The first reader that reads `text` as something other than `value`: what it read or threw; undefined if none. */
export const mismatch = (text: string, value: unknown): string | undefined => {
  for (const reader of READERS) {
    let read: unknown
    try {
      read = reader.read(text)
    } catch (error) {
      return `${reader.name} threw ${(error as Error).message.split("\n")[0] ?? ""}`
    }
    if (!same(read, value)) return `${reader.name} read ${JSON.stringify(read)}`
  }
  return undefined
}
