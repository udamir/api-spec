// Round trip through the writer and `parse`: generated JSON values written by `stringify` under every scalar style
// read back unchanged with `parse` under the core schema and YAML 1.1 (with merge keys on, as 1.1 has them), and
// every scalar through `yamlScalar` and every key through `yamlKey` likewise. 100,000 values per option set with
// ASPEC_LINT_FULL=1, else 5,000.

import { describe, expect, it } from "vite-plus/test"
import { stringify, yamlKey, yamlScalar, type StringifyOptions } from "../../src/emit/index.ts"
import { parse, type ParseOptions } from "../../src/parse/index.ts"
import { same } from "../emit/readers.ts"
import { random, randomScalar, randomString, randomValue } from "../emit/values.ts"

const COUNT = process.env["ASPEC_LINT_FULL"] === "1" ? 100_000 : 5_000

/** Option sets that use every style of every kind of string at least once (the writer's round-trip sets). */
const OPTION_SETS: readonly StringifyOptions[] = [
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

const SCHEMAS: readonly ParseOptions[] = [{}, { schema: "yaml-1.1" }]

/** What `parse` reads differently from `value` under each schema, if anything. */
const mismatch = (text: string, value: unknown): string | undefined => {
  for (const options of SCHEMAS) {
    let read: unknown
    try {
      read = parse(text, options)
    } catch (error) {
      return `${JSON.stringify(options)} threw ${(error as Error).message}`
    }
    if (!same(read, value)) return `${JSON.stringify(options)} read ${JSON.stringify(read)}`
  }
  return undefined
}

describe("stringify, then parse", () => {
  OPTION_SETS.forEach((options, index) => {
    it(`options ${JSON.stringify(options)}`, () => {
      const next = random(5000 + index)
      const found: string[] = []
      for (let i = 0; i < COUNT && found.length < 5; i++) {
        const value = randomValue(next, 3, i % 2 === 0)
        const text = stringify(value, options)
        const wrong = mismatch(text, value)
        if (wrong !== undefined) found.push(`${JSON.stringify(value)} as ${JSON.stringify(text)}: ${wrong}`)
      }
      expect(found).toEqual([])
    })
  })
})

describe("yamlScalar and yamlKey, then parse", () => {
  OPTION_SETS.forEach((options, index) => {
    it(`options ${JSON.stringify(options)}`, () => {
      const next = random(6000 + index)
      const found: string[] = []
      for (let i = 0; i < COUNT && found.length < 5; i++) {
        const scalar = randomScalar(next, i % 2 === 0)
        const text = yamlScalar(scalar, options)
        const wrong = mismatch(`${text}\n`, scalar) ?? mismatch(`- ${text}\n`, [scalar])
        if (wrong !== undefined) found.push(`scalar ${JSON.stringify(scalar)} as ${JSON.stringify(text)}: ${wrong}`)
        const key = randomString(next, i % 2 === 1)
        const entry = `${yamlKey(key, options)}: 1\n`
        const wrongKey = mismatch(entry, Object.defineProperty({}, key, { value: 1, enumerable: true }))
        if (wrongKey !== undefined) found.push(`key ${JSON.stringify(key)} as ${JSON.stringify(entry)}: ${wrongKey}`)
      }
      expect(found).toEqual([])
    })
  })
})

describe("stringify, then parse, at depth", () => {
  it("a 5,000-level value (block indentation makes the text quadratic in the depth)", () => {
    let value: unknown = "leaf"
    for (let i = 0; i < 5_000; i++) value = i % 2 === 0 ? [value] : { k: value }
    expect(same(parse(stringify(value)), value)).toBe(true)
  })
})
