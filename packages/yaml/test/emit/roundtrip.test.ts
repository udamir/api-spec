// Round-trip fuzz of the writer: generated JSON values written with `stringify` under every scalar style read back
// unchanged by yaml 2.9.1 (YAML 1.2 core and YAML 1.1) and js-yaml 5.6.0, and by `@stoplight/yaml` 4.3.0 (Spectral's
// reader, over yaml-ast-parser) where its grammar applies; every scalar through `yamlScalar` and every key through
// `yamlKey` likewise, each byte-identical to what `stringify` writes. 100,000 values per option set with
// ASPEC_LINT_FULL=1, else 5,000.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { stringify, yamlKey, yamlScalar, type StringifyOptions } from "../../src/emit/index.ts"
import { mismatch, same } from "./readers.ts"
import { random, randomScalar, randomString, randomValue } from "./values.ts"

const require = createRequire(import.meta.url)
/** `@stoplight/yaml` 4.3.0 as Spectral 6.17.1 calls it (a test-only devDependency, D-181). */
const { parseWithPointers } = require("@stoplight/yaml") as {
  readonly parseWithPointers: (text: string, options: object) => { data: unknown; diagnostics: readonly unknown[] }
}
const spectralParse = (text: string): { data: unknown; diagnostics: readonly unknown[] } =>
  parseWithPointers(text, { mergeKeys: true, ignoreDuplicateKeys: false, json: true })

const COUNT = process.env["ASPEC_LINT_FULL"] === "1" ? 100_000 : 5_000

/** Option sets that use every style of every kind of string at least once. */
export const OPTION_SETS: readonly StringifyOptions[] = [
  {},
  { quote: "single", multiline: "folded" },
  { multiline: "folded", lineWidth: 8, indent: 4 },
  { string: "single", key: "single", multiline: "single" },
  { string: "double", key: "double", multiline: "double", indent: 1 },
  { multiline: "plain", quote: "single" },
  { multiline: "plain" },
  { multiline: "single", indent: 3 },
  { multiline: "literal", quote: "single", indent: 9 },
  { multiline: "folded", lineWidth: 1, quote: "single", key: "double" },
]

const failures = (count: number, seed: number, options: StringifyOptions, clean: boolean): string[] => {
  const next = random(seed)
  const found: string[] = []
  for (let i = 0; i < count && found.length < 5; i++) {
    const value = randomValue(next, 3, clean)
    const text = stringify(value, options)
    const wrong = mismatch(text, value)
    if (wrong !== undefined) found.push(`${JSON.stringify(value)} as ${JSON.stringify(text)}: ${wrong}`)
  }
  return found
}

describe("stringify round trip through yaml (1.2, 1.1) and js-yaml", () => {
  OPTION_SETS.forEach((options, index) => {
    it(`options ${JSON.stringify(options)}`, () => {
      expect(failures(COUNT, 1000 + index, options, false)).toEqual([])
      expect(failures(COUNT, 2000 + index, options, true)).toEqual([])
    })
  })
})

/**
 * Values yaml-ast-parser (the Spectral grammar) and `@stoplight/yaml` read differently from YAML 1.2: their known gaps,
 * not the writer's.
 */
const outsideSpectralGrammar = (value: unknown): boolean => {
  // leading empty lines and keep chomping of block scalars, explicit indentation indicators, lines starting with a
  // tab in folded scalars, `''` in multi-row single-quoted scalars, quoted `<<` keys (Spectral merges them), `__proto__`
  // keys (`@stoplight/yaml` assigns them to a plain object, which sets its prototype)
  if (typeof value === "string") return /^\n|\n\n$|^[ \t]|\n[ \t]|'/.test(value) && value.includes("\n")
  if (typeof value !== "object" || value === null) return false
  return Object.entries(value).some(
    ([key, item]) => key === "<<" || key === "__proto__" || outsideSpectralGrammar(item),
  )
}

describe("stringify round trip through @stoplight/yaml (Spectral's reader) where its grammar applies", () => {
  OPTION_SETS.forEach((options, index) => {
    it(`options ${JSON.stringify(options)}`, () => {
      const next = random(3000 + index)
      const found: string[] = []
      let checked = 0
      for (let i = 0; i < COUNT && found.length < 5; i++) {
        const value = randomValue(next, 3, i % 2 === 0)
        if (outsideSpectralGrammar(value)) continue
        checked++
        const text = stringify(value, options)
        const doc = spectralParse(text)
        if (doc.diagnostics.length > 0 || !same(doc.data, value))
          found.push(`${JSON.stringify(value)} as ${JSON.stringify(text)}`)
      }
      expect(found).toEqual([])
      expect(checked).toBeGreaterThan(COUNT / 2)
    })
  })
})

describe("yamlScalar and yamlKey", () => {
  OPTION_SETS.forEach((options, index) => {
    it(`are what stringify writes, and read back, under ${JSON.stringify(options)}`, () => {
      const next = random(4000 + index)
      const found: string[] = []
      for (let i = 0; i < COUNT && found.length < 5; i++) {
        const scalar = randomScalar(next, i % 2 === 0)
        const text = yamlScalar(scalar, options)
        const member = `${yamlKey("k", options)}: ${text}\n`
        if (stringify({ k: scalar }, options) !== member || stringify([scalar], options) !== `- ${text}\n`)
          found.push(`scalar ${JSON.stringify(scalar)}: ${JSON.stringify(text)} is not what stringify writes`)
        const wrong = mismatch(member, { k: scalar }) ?? mismatch(`- ${text}\n`, [scalar])
        if (wrong !== undefined) found.push(`scalar ${JSON.stringify(scalar)} as ${JSON.stringify(text)}: ${wrong}`)
        const key = randomString(next, i % 2 === 1)
        const keyText = yamlKey(key, options)
        const entry = `${keyText}: 1\n`
        if (stringify({ [key]: 1 }, options) !== entry)
          found.push(`key ${JSON.stringify(key)}: not what stringify writes`)
        const wrongKey = mismatch(entry, Object.defineProperty({}, key, { value: 1, enumerable: true }))
        if (wrongKey !== undefined) found.push(`key ${JSON.stringify(key)} as ${JSON.stringify(keyText)}: ${wrongKey}`)
      }
      expect(found).toEqual([])
    })
  })
})
