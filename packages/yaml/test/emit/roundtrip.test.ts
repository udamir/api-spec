// Round-trip fuzz of the writer: generated JSON values written with `stringify` under every scalar style read back
// unchanged by yaml 2.9.1 (YAML 1.2 core and YAML 1.1) and js-yaml 4.3.2, and by @api-spec/yaml's own (Spectral) parser
// where its grammar applies; every scalar through `yamlScalar` and every key through `yamlKey` likewise, each
// byte-identical to what `stringify` writes. 100,000 values per option set with FAST_LINT_FULL=1, else 5,000.

import { describe, expect, it } from "vite-plus/test"
import { parse as spectralParse } from "../../src/document.ts"
import { stringify, yamlKey, yamlScalar, type StringifyOptions } from "../../src/emit/index.ts"
import { mismatch, same } from "./readers.ts"
import { random, randomScalar, randomString, randomValue } from "./values.ts"

const COUNT = process.env["FAST_LINT_FULL"] === "1" ? 100_000 : 5_000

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

/** Strings yaml-ast-parser (the Spectral grammar) reads differently from YAML 1.2: its known gaps, not the writer's. */
const outsideSpectralGrammar = (value: unknown): boolean => {
  // leading empty lines and keep chomping of block scalars, explicit indentation indicators, lines starting with a
  // tab in folded scalars, `''` in multi-row single-quoted scalars, quoted `<<` keys (Spectral merges them)
  if (typeof value === "string") return /^\n|\n\n$|^[ \t]|\n[ \t]|'/.test(value) && value.includes("\n")
  if (typeof value !== "object" || value === null) return false
  return Object.entries(value).some(([key, item]) => key === "<<" || outsideSpectralGrammar(item))
}

describe("stringify round trip through @api-spec/yaml's Spectral parser where its grammar applies", () => {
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
        if (doc.errors.length > 0 || !same(doc.data, value))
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
