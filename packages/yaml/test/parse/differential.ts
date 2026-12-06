// The data differential of `parse` against yaml 2.9.1 (YAML 1.2 core, no merge keys) and js-yaml 4.3.2 (its default
// schema: merge keys on, timestamps as dates) on the corpora: per file, whether the data is equal and, when not, the
// first differing path. Equality is structural with `Object.is` for scalars and follows shared objects once.
//   node --conditions=source test/parse/differential.ts [dir...]   prints the differences and their count

import { createRequire } from "node:module"
import { readFileSync } from "node:fs"
import { parse as yamlParse } from "yaml"
import { parse } from "../../src/parse/index.ts"
import { CORPUS, listFiles, TEST_CORPUS } from "../corpora.ts"

const require = createRequire(import.meta.url)
const { load } = require("js-yaml") as { readonly load: (text: string) => unknown }

/** The first path where `a` and `b` differ (`Object.is` for scalars, own keys in order), or undefined. */
export const firstDifference = (a: unknown, b: unknown): string | undefined => {
  const seen = new Map<object, object>()
  const stack: [unknown, unknown, string][] = [[a, b, ""]]
  for (let entry = stack.pop(); entry !== undefined; entry = stack.pop()) {
    const [x, y, path] = entry
    if (typeof x !== "object" || x === null || typeof y !== "object" || y === null) {
      if (!Object.is(x, y)) return `${path || "/"}: ${String(x)} vs ${String(y)}`
      continue
    }
    if (seen.get(x) === y) continue
    seen.set(x, y)
    if (Array.isArray(x) !== Array.isArray(y)) return `${path || "/"}: array vs object`
    const keys = Object.keys(x)
    const other = Object.keys(y)
    if (keys.join("\0") !== other.join("\0")) return `${path || "/"}: keys ${keys.length} vs ${other.length}`
    for (const key of keys) stack.push([Reflect.get(x, key), Reflect.get(y, key), `${path}/${key}`])
  }
  return undefined
}

type Read = (text: string) => unknown

const outcome = (read: Read, text: string): { data?: unknown; error?: string } => {
  try {
    return { data: read(text) }
  } catch (error) {
    return { error: (error as Error).message.split("\n")[0] ?? "" }
  }
}

/** How `ours` and `theirs` read `text`: undefined when alike (the same data, or both throw). */
export const compare = (ours: Read, theirs: Read, text: string): string | undefined => {
  const a = outcome(ours, text)
  const b = outcome(theirs, text)
  if (a.error !== undefined || b.error !== undefined) {
    if (a.error !== undefined && b.error !== undefined) return undefined
    return a.error === undefined ? `they throw: ${b.error}` : `we throw: ${a.error}`
  }
  return firstDifference(a.data, b.data)
}

export const READERS: Readonly<Record<string, { ours: Read; theirs: Read }>> = {
  yaml: { ours: (text) => parse(text), theirs: (text) => yamlParse(text, { maxAliasCount: -1, logLevel: "error" }) },
  "js-yaml": { ours: (text) => parse(text, { merge: true }), theirs: (text) => load(text) },
}

if (import.meta.main) {
  const dirs = process.argv.length > 2 ? process.argv.slice(2) : [CORPUS, TEST_CORPUS]
  const files = dirs.flatMap((dir) => listFiles(dir)).filter((file) => /\.ya?ml$/.test(file))
  for (const [name, { ours, theirs }] of Object.entries(READERS)) {
    let count = 0
    for (const file of files) {
      const difference = compare(ours, theirs, readFileSync(file, "utf8"))
      if (difference === undefined) continue
      count++
      console.log(`${name} ${file}: ${difference.slice(0, 200)}`)
    }
    console.log(`${name}: ${count} of ${files.length} files differ`)
  }
}
