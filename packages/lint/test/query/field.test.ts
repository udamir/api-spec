import { describe, expect, it } from "vite-plus/test"
import { selectField } from "../../src/query/field.ts"
import { fieldPathOf, toFieldPath } from "../../src/query/field-path.ts"

describe("toFieldPath (lodash's toPath)", () => {
  it("splits dots and brackets", () => {
    expect(toFieldPath("a")).toEqual(["a"])
    expect(toFieldPath("info.license.url")).toEqual(["info", "license", "url"])
    expect(toFieldPath("a[0].c")).toEqual(["a", "0", "c"])
    expect(toFieldPath("a['b.c']")).toEqual(["a", "b.c"])
    expect(toFieldPath('a["x"]')).toEqual(["a", "x"])
    expect(toFieldPath("a['q\\\\t']")).toEqual(["a", "q\\t"])
    expect(toFieldPath("a[-1]")).toEqual(["a", "-1"])
    expect(toFieldPath("a[1.5]")).toEqual(["a", "1.5"])
    expect(toFieldPath("a[b]")).toEqual(["a", "b"])
  })

  it("keeps lodash's empty segments", () => {
    expect(toFieldPath(".a")).toEqual(["", "a"])
    expect(toFieldPath("a..b")).toEqual(["a", "", "b"])
    expect(toFieldPath("a[]")).toEqual(["a", ""])
    expect(toFieldPath("a.b.")).toEqual(["a", "b", ""])
    expect(toFieldPath("")).toEqual([])
  })
})

describe("selectField (Spectral's getLintTargets)", () => {
  const value = { a: { b: 1, "b.c": 2 }, "a.b": 3, x: [{ c: 4 }], s: "str", n: null, servers: [{ $ref: "#/r" }, {}] }

  it("targets the node itself without a field or on a primitive", () => {
    expect(selectField(value, undefined)).toEqual([{ path: [], value }])
    expect(selectField("text", "length")).toEqual([{ path: [], value: "text" }])
    expect(selectField(null, "a")).toEqual([{ path: [], value: null }])
  })

  it("targets every key for @key", () => {
    expect(selectField({ a: 1, b: 2 }, "@key")).toEqual([
      { path: ["a"], value: "a" },
      { path: ["b"], value: "b" },
    ])
    expect(selectField(["x"], "@key")).toEqual([{ path: ["0"], value: "0" }])
    expect(selectField({}, "@key")).toEqual([{ path: [], value: undefined }])
  })

  it("reads lodash paths as lodash's get does", () => {
    expect(selectField(value, "a.b")).toEqual([{ path: ["a", "b"], value: 3 }])
    expect(selectField(value, "x[0].c")).toEqual([{ path: ["x", "0", "c"], value: 4 }])
    expect(selectField(value, "a['b.c']")).toEqual([{ path: ["a", "b.c"], value: 2 }])
    expect(selectField(value, "s.length")).toEqual([{ path: ["s", "length"], value: 3 }])
    expect(selectField(value, "s.0")).toEqual([{ path: ["s", "0"], value: "s" }])
    expect(selectField(value, "n.x")).toEqual([{ path: ["n", "x"], value: undefined }])
    expect(selectField(value, "missing")).toEqual([{ path: ["missing"], value: undefined }])
    expect(selectField(value, "toString")).toEqual([{ path: ["toString"], value: undefined }])
    expect(selectField(value, "x.length")).toEqual([{ path: ["x", "length"], value: 1 }])
  })

  it("runs fields starting with $ as jsonpath-plus does, with string paths", () => {
    expect(selectField(value, "$.servers.*.$ref")).toEqual([{ path: ["servers", "0", "$ref"], value: "#/r" }])
    expect(selectField(value, "$")).toEqual([{ path: [], value }])
    expect(selectField(value, "$.servers.*.$ref")).toHaveLength(1)
    expect(selectField(value, "$.nothing")).toEqual([{ path: [], value: undefined }])
  })

  it("reads a field like $ref as jsonpath-plus does: the member, not the root", () => {
    expect(selectField({ $ref: "#/x", ref: 1 }, "$ref")).toEqual([{ path: ["$ref"], value: "#/x" }])
    expect(selectField({ $a: { b: 2 } }, "$a.b")).toEqual([{ path: ["$a", "b"], value: 2 }])
  })
})

describe("fieldPathOf", () => {
  it("parses a field once and gives the same path again, within a bound", () => {
    const first = fieldPathOf("a.b[0]")
    expect(first).toEqual(["a", "b", "0"])
    expect(fieldPathOf("a.b[0]")).toBe(first)
    for (let i = 0; i <= 4097; i++) fieldPathOf(`x.${i}`)
    expect(fieldPathOf("a.b[0]")).not.toBe(first)
    expect(fieldPathOf("a.b[0]")).toEqual(first)
  })

  it("hands each target a path of its own", () => {
    const [one] = selectField({ a: { b: 1 } }, "a.b")
    const [two] = selectField({ a: { b: 2 } }, "a.b")
    expect(one?.path).toEqual(["a", "b"])
    expect(one?.path).not.toBe(two?.path)
  })
})
