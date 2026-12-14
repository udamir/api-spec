// Inputs of the writer comparison: the corpus's YAML documents read as data (yaml 2.9.1, YAML 1.2 core: the JSON data
// model), and the strings of Stripe's description as scalars (every string value) and as keys (every key).

import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { CORPUS } from "../../test/corpora.ts"

const require = createRequire(import.meta.url)
const yaml = require("yaml") as { parse: (text: string, options?: object) => unknown }

const read = (name: string): unknown => yaml.parse(readFileSync(join(CORPUS, name), "utf8"), { maxAliasCount: -1 })

const documents = (input: string): unknown[] => {
  if (input === "stripe") return [read("oas-stripe_com.yaml")]
  if (input === "corpus")
    return readdirSync(CORPUS)
      .filter((name) => /\.ya?ml$/.test(name))
      .sort()
      .map(read)
  throw new Error(`no input ${input}`)
}

/** Every string value (`scalar`) or key (`key`) of `value`, in document order. */
const strings = (value: unknown, kind: string, out: string[]): string[] => {
  const stack = [value]
  for (let item = stack.pop(); item !== undefined || stack.length > 0; item = stack.pop()) {
    if (typeof item === "string" && kind === "scalar") out.push(item)
    else if (Array.isArray(item)) stack.push(...(item as unknown[]))
    else if (typeof item === "object" && item !== null) {
      if (kind === "key") out.push(...Object.keys(item))
      stack.push(...Object.values(item))
    }
  }
  return out
}

/** The items one iteration writes: documents, or the scalars or keys of the documents. */
export const emitInput = (input: string, kind: string): unknown[] => {
  const values = documents(input)
  return kind === "document" ? values : values.flatMap((value) => strings(value, kind, []))
}
