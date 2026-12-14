// `toFieldPath`, `isFieldKey` and `selectField` on dot and bracket paths against lodash 4.18.1's `toPath` and `get`
// (the lodash Spectral loads): the `then.field` values of the rules and fixtures, edge cases, and generated paths.

import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { selectField } from "../../src/query/field.ts"
import { isFieldKey, plusPath, toFieldPath } from "../../src/query/field-path.ts"
import { lodash, memberValues, RUNS } from "../support/lodash-oracle.ts"

const EDGES = [
  "",
  ".",
  "..",
  ".a",
  "..a",
  "a.",
  "a..b",
  "a...b",
  "a[]",
  "[]",
  "[].",
  "[][]",
  "a[].b",
  "a[][]",
  "a.b[0]['c.d']",
  "a[0].c",
  "a['b.c']",
  'a["x"]',
  "a['q\\'t']",
  "a['q\\\\t']",
  "['a\\\nb']",
  "['a\\ b']",
  "['a\\",
  "['x'y]",
  "['x'",
  '["a]"]',
  "['a[']",
  "['a'].b",
  "[1.]",
  "[1.5]",
  "[1.5.]",
  "[-1]",
  "[--1]",
  "[-]",
  "[ 1 ]",
  "[٣]",
  "a[b]",
  "a]b",
  "a[0",
  "a\n.b",
  "a.b.c.d.e",
  "$ref",
  "😀.é[0]",
]

/** A null-prototype object holding "PATH" at the path lodash reads for `field`, and "KEY" at `field` itself when asked. */
const probe = (field: string, withKey: boolean): object => {
  const root: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  let node = root
  const path = lodash.toPath(field)
  path.forEach((key, i) => {
    if (i === path.length - 1) node[key] = "PATH"
    else node = node[key] = Object.create(null) as Record<string, unknown>
  })
  if (withKey) root[field] = "KEY"
  return root
}

const lintPath = (field: string): boolean => field !== "@key" && !field.startsWith("$")

const agrees = (field: string): void => {
  expect(toFieldPath(field), JSON.stringify(field)).toEqual(lodash.toPath(field))
  if (!lintPath(field)) return
  for (const withKey of [false, true]) {
    const value = probe(field, withKey)
    const [target] = selectField(value, field)
    expect(target, JSON.stringify(field)).toEqual({ path: lodash.toPath(field), value: lodash.get(value, field) })
  }
}

const PATH_UNITS = [".", "[", "]", "'", '"', "\\", "0", "1", "9", "-", "a", "b", "x", "_", " ", "\n", " ", "é", "😀"]
const pathString = fc.oneof(
  fc.string({ unit: fc.constantFrom(...PATH_UNITS), maxLength: 14 }),
  fc.string({ unit: fc.constantFrom(".", "[", "]", "'", "\\", "1", "a"), maxLength: 10 }),
  fc.string({ unit: "binary", maxLength: 8 }),
)

describe("toFieldPath and selectField against lodash's toPath and get", () => {
  it("on lodash 4.18.1", () => {
    expect(lodash.VERSION).toBe("4.18.1")
  })

  it("on every then.field of the rules and fixtures", () => {
    const fields = memberValues("field")
    expect(fields.length).toBeGreaterThan(40)
    for (const field of fields) agrees(field)
  })

  it("on edge cases", () => {
    for (const field of EDGES) agrees(field)
  })

  it("on generated paths", () => {
    fc.assert(
      fc.property(pathString, (field) => agrees(field)),
      { numRuns: RUNS, seed: 20261213 },
    )
  })

  it("on the paths of jsonpath-plus results (`toPathString`, then `toPath`)", () => {
    const segment = fc.oneof(fc.string({ unit: fc.constantFrom(...PATH_UNITS), maxLength: 6 }), fc.nat({ max: 99 }))
    fc.assert(
      fc.property(fc.array(segment, { maxLength: 5 }), (path) => {
        const text = path.map((s) => (/^[0-9*]+$/u.test(String(s)) ? `[${s}]` : `['${s}']`)).join("")
        expect(plusPath(path)).toEqual(lodash.toPath(text))
      }),
      { numRuns: RUNS, seed: 20261214 },
    )
  })
})

describe("isFieldKey", () => {
  it("reads inherited members as keys", () => {
    expect(isFieldKey("a.b", Object.create({ "a.b": 1 }) as object)).toBe(true)
    expect(isFieldKey("a.b", {})).toBe(false)
    expect(isFieldKey("a[0]", {})).toBe(false)
    expect(isFieldKey("a[0", {})).toBe(true)
    expect(isFieldKey("a b", {})).toBe(true)
    expect(isFieldKey("", {})).toBe(true)
    expect(isFieldKey("['x']", {})).toBe(false)
    expect(isFieldKey("['[x']", {})).toBe(false)
    expect(isFieldKey("['[x'", {})).toBe(true)
  })
})
