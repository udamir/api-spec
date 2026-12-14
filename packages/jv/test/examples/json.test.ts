// JSON values of the example engine: member reads, pointers, URI fragment pointers, reference chains, message texts.

import { describe, expect, it } from "vite-plus/test"
import {
  getPath,
  isRef,
  pointerToPath,
  quote,
  read,
  resolveRef,
  targetPath,
  templateText,
  toPointer,
  valueAt,
} from "../../src/examples/json.ts"

describe("members and paths", () => {
  it("reads members as a property read does, inherited ones included", () => {
    expect([read({ a: 1 }, "a"), read([1, 2], 1), read([1, 2], "length")]).toEqual([1, 2, 2])
    expect(read({}, "constructor")).toBe(Object)
  })

  it("writes JSON Pointers with escaped tokens", () => {
    expect([toPointer([]), toPointer([""]), toPointer(["a/b", "c~d", 0, "x y"])]).toEqual(["", "/", "/a~1b/c~0d/0/x y"])
  })

  it("follows own members of objects and arrays only", () => {
    const root = { a: { b: [10, { c: "s" }] }, s: "text", n: null, "": { "": 1 } }
    for (const at of [getPath, valueAt]) {
      expect(at(root, [])).toBe(root)
      expect(at(root, ["a", "b", 1, "c"])).toBe("s")
      expect(at(root, ["a", "b", "1", "c"])).toBe("s")
      expect(at(root, ["a", "b", "length"])).toBe(2)
      expect(at(root, ["", ""])).toBe(1)
      expect([at(root, ["s", "length"]), at(root, ["s", 0]), at(root, ["n", "x"])]).toEqual([
        undefined,
        undefined,
        undefined,
      ])
      expect([at(root, ["a", "constructor"]), at(root, ["x", "y"]), at(5, ["a"]), at(5, [])]).toEqual([
        undefined,
        undefined,
        undefined,
        5,
      ])
    }
  })

  it("knows Reference Objects: plain objects with a string $ref", () => {
    expect([isRef({ $ref: "#" }), isRef(Object.assign(Object.create(null), { $ref: "#" }))]).toEqual([true, true])
    expect([
      isRef({ $ref: 1 }),
      isRef([]),
      isRef("#"),
      isRef(
        new (class {
          $ref = "#"
        })(),
      ),
    ]).toEqual([false, false, false, false])
  })
})

describe("URI fragment pointers", () => {
  it("needs a hash, then nothing or a slash", () => {
    expect(() => pointerToPath("")).toThrow("URI fragment identifiers must begin with a hash")
    expect(() => pointerToPath("/a")).toThrow(URIError)
    expect(() => pointerToPath("# /a")).toThrow("Invalid JSON Pointer syntax.")
    expect([pointerToPath("#"), pointerToPath("#/"), pointerToPath("#//a/")]).toEqual([[], [""], ["", "a", ""]])
  })

  it("percent-decodes tokens before the ~ escapes", () => {
    expect(pointerToPath("#/%7e1/%7E0/~01/a%2Fb/%C3%A9/%f0%9f%98%80x")).toEqual(["/", "~", "~1", "a/b", "é", "😀x"])
  })

  it("keeps the escapes that are not UTF-8, decoding the ASCII ones of the same token", () => {
    expect(pointerToPath("#/%C3%A9%/%25%E0/%41%C3/%%41/%4G%41/%ED%A0%80/%2")).toEqual([
      "%C3%A9%",
      "%%E0",
      "A%C3",
      "%A",
      "%4GA",
      "%ED%A0%80",
      "%2",
    ])
  })

  it("gives the path of local references only", () => {
    expect([targetPath("#/a~1b"), targetPath("#"), targetPath("x.yaml#/a"), targetPath("#a")]).toEqual([
      ["a/b"],
      [],
      undefined,
      undefined,
    ])
  })
})

/** A document whose references r0 .. r(hops - 1) chain to r(hops), which holds `{ v: 1 }`. */
const chain = (hops: number): Record<string, unknown> => {
  const root: Record<string, unknown> = { [`r${hops}`]: { v: 1 } }
  for (let i = 0; i < hops; i++) root[`r${i}`] = { $ref: `#/r${i + 1}` }
  return root
}

describe("reference chains", () => {
  it("follows local references to the first value that is not one", () => {
    const root = {
      a: { $ref: "#/b" },
      b: { $ref: "#/c/0" },
      c: [{ v: 1 }],
      s: { $ref: "#/n" },
      n: null,
      h: { $ref: "#" },
    }
    expect(resolveRef(root, root.a, ["x"])).toEqual({ value: { v: 1 }, path: ["c", "0"] })
    expect(resolveRef(root, root.s)).toEqual({ value: null, path: ["n"] })
    expect(resolveRef(root, root.h).value).toBe(root)
    expect(resolveRef(root, root.c, ["c"])).toEqual({ value: root.c, path: ["c"] })
    expect(resolveRef(root, 5)).toEqual({ value: 5, path: undefined })
    expect(resolveRef(5, { $ref: "#" })).toEqual({ value: 5, path: [] })
  })

  it("follows at most 64 references", () => {
    // `{ $ref: "#/r0" }` and the references r0 .. r62 make 64 references to follow; one more is too many.
    expect(resolveRef(chain(63), { $ref: "#/r0" }, ["x"])).toEqual({ value: { v: 1 }, path: ["r63"] })
    expect(resolveRef(chain(64), { $ref: "#/r0" })).toEqual({ value: undefined, path: undefined })
  })

  it("ends unresolved on external, missing, malformed and cyclic references", () => {
    const root = { a: { $ref: "#/b" }, b: { $ref: "#/a" } }
    for (const ref of ["x.yaml#/a", "#/nope", "#a", "#/a"])
      expect(resolveRef(root, { $ref: ref })).toEqual({ value: undefined, path: undefined })
  })
})

describe("message texts", () => {
  it("prints template values as JavaScript joins them", () => {
    expect([templateText(1), templateText(null), templateText(undefined), templateText("s")]).toEqual([
      "1",
      "null",
      "undefined",
      "s",
    ])
    expect(templateText([1, [2, [3]], null, [undefined, "a"], { a: 1 }])).toBe("1,2,3,,,a,[object Object]")
    expect([templateText(new Date(0)), templateText(Object.create(null)), templateText(Symbol("q"))]).toEqual([
      "[object Object]",
      "[object Object]",
      "Symbol(q)",
    ])
  })

  it("quotes values as JSON, cut after 59 UTF-16 code units", () => {
    expect([quote('a"b'), quote(1), quote(NaN), quote({ b: 1, a: [1] }), quote(undefined)]).toEqual([
      '"a\\"b"',
      "1",
      "null",
      '{"b":1,"a":[1]}',
      "undefined",
    ])
    expect(quote("x".repeat(60))).toBe(`"${"x".repeat(60)}"`)
    expect(quote("x".repeat(61))).toBe(`"${"x".repeat(59)}…"`)
    expect(quote(`${"x".repeat(58)}😀x`)).toBe(`"${"x".repeat(58)}\\ud83d…"`)
    expect(quote({ a: "x".repeat(80) })).toBe(`{"a":"${"x".repeat(53)}…`)
    expect(quote(Symbol("q"))).toBe("Symbol(q)")
  })
})
