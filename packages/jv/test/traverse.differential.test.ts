// Differential test on generated schemas (fast-check) and the corpus: `traverse` must make the visits of
// json-schema-traverse 1.0.0 (the walk of Ajv's `getSchemaRefs`), with the same objects, pointers, parent data and
// keys in the same order. Member names that are also `Object.prototype` names are left out: the vendor reads them
// as keywords, `traverse` does not.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import * as fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { traverse } from "../src/traverse.ts"

const require = createRequire(import.meta.url)
type Pre = (...args: unknown[]) => void
const jsonSchemaTraverse = createRequire(require.resolve("ajv"))("json-schema-traverse") as (
  schema: unknown,
  options: { allKeys?: boolean },
  callback: Pre,
) => void
const { parse: parseYaml } = require("@stoplight/yaml")

const RUNS = Number(process.env["FAST_LINT_RUNS"] ?? (process.env["FAST_LINT_FULL"] === "1" ? 20000 : 1500))
const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"

/** Every keyword of drafts 4 to 2020-12, OpenAPI and AsyncAPI schema keywords, and plain names. */
const KEYS = [
  "$schema", "$id", "id", "$ref", "$anchor", "$dynamicRef", "$dynamicAnchor", "$recursiveRef", "$recursiveAnchor",
  "$vocabulary", "$comment", "$defs", "definitions", "type", "enum", "const", "multipleOf", "maximum",
  "exclusiveMaximum", "minimum", "exclusiveMinimum", "maxLength", "minLength", "pattern", "maxItems", "minItems",
  "uniqueItems", "maxContains", "minContains", "maxProperties", "minProperties", "required", "dependentRequired",
  "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "dependentSchemas", "prefixItems", "items",
  "additionalItems", "contains", "properties", "patternProperties", "additionalProperties", "propertyNames",
  "unevaluatedItems", "unevaluatedProperties", "dependencies", "format", "contentEncoding", "contentMediaType",
  "contentSchema", "title", "description", "default", "deprecated", "readOnly", "writeOnly", "examples", "example",
  "nullable", "discriminator", "xml", "externalDocs", "x-ext", "errorMessage", "a", "a/b", "~0", "b~1c", "", "0",
] // prettier-ignore

const { value: valueArbitrary } = fc.letrec((tie) => ({
  value: fc.oneof(
    { depthSize: "medium", withCrossShrink: true },
    { arbitrary: fc.constantFrom(1, "s", true, null), weight: 1 },
    { arbitrary: fc.array(tie("value"), { maxLength: 3 }), weight: 1 },
    {
      arbitrary: fc.dictionary(fc.constantFrom(...KEYS), tie("value"), { maxKeys: 6, noNullPrototype: true }),
      weight: 3,
    },
  ),
}))

/** The visits as comparable rows: object identities as first-seen numbers. */
const rows = (walk: (schema: unknown, allKeys: boolean, push: (row: unknown[]) => void) => void) => {
  return (schema: unknown, allKeys: boolean): unknown[][] => {
    const ids = new Map<unknown, number>()
    const id = (value: unknown): number | undefined => {
      if (value === undefined) return undefined
      if (!ids.has(value)) ids.set(value, ids.size)
      return ids.get(value)
    }
    const out: unknown[][] = []
    walk(schema, allKeys, (row) => out.push(row.map((cell, i) => (i === 0 || i === 4 ? id(cell) : cell))))
    return out
  }
}
const ours = rows((schema, allKeys, push) =>
  traverse(schema, allKeys, (v) => push([v.schema, v.pointer, v.parentPointer, v.parentKeyword, v.parent, v.key])),
)
const vendor = rows((schema, allKeys, push) =>
  jsonSchemaTraverse(schema, { allKeys }, (...[node, pointer, , parentPointer, parentKeyword, parent, key]) =>
    push([node, pointer, parentPointer, parentKeyword, parent, key]),
  ),
)

const corpus = (): string[] => (existsSync(CORPUS) ? readdirSync(CORPUS).filter((f) => /\.(json|ya?ml)$/.test(f)) : [])

describe("traverse against json-schema-traverse 1.0.0", () => {
  it.each([false, true])("makes the same visits on generated schemas (allKeys %s)", (allKeys) => {
    fc.assert(
      fc.property(valueArbitrary, (schema) => {
        expect(ours(schema, allKeys)).toEqual(vendor(schema, allKeys))
      }),
      { numRuns: RUNS, seed: 42 },
    )
  })

  it("makes the same visits on every keyword with every kind of value", () => {
    const values = [{ a: { b: 1 } }, [{ a: 1 }, 2, [{}]], { x: [{ y: {} }] }, 5, null]
    for (const key of KEYS)
      for (const value of values)
        for (const allKeys of [false, true])
          expect(ours({ [key]: value }, allKeys)).toEqual(vendor({ [key]: value }, allKeys))
  })

  it.skipIf(corpus().length === 0)("makes the same visits on the corpus documents", () => {
    for (const file of corpus()) {
      const text = readFileSync(join(CORPUS, file), "utf8")
      const document: unknown = file.endsWith(".json") ? JSON.parse(text) : parseYaml(text)
      for (const allKeys of [false, true]) expect(ours(document, allKeys)).toEqual(vendor(document, allKeys))
    }
  })
})
