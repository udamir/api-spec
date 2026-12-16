import { describe, expect, it } from "vite-plus/test"
import {
  escapePathKey,
  escapePointerToken,
  fromPointer,
  getPath,
  isPathPrefix,
  toFragmentPointer,
  toPointer,
  unescapePathKey,
  unescapePointerToken,
} from "../../src/core/path.ts"

// RFC 6901 section 5: the example document and what each pointer evaluates to.
const DOCUMENT = {
  foo: ["bar", "baz"],
  "": 0,
  "a/b": 1,
  "c%d": 2,
  "e^f": 3,
  "g|h": 4,
  "i\\j": 5,
  'k"l': 6,
  " ": 7,
  "m~n": 8,
}

const STRING_POINTERS: [string, unknown][] = [
  ["", DOCUMENT],
  ["/foo", ["bar", "baz"]],
  ["/foo/0", "bar"],
  ["/", 0],
  ["/a~1b", 1],
  ["/c%d", 2],
  ["/e^f", 3],
  ["/g|h", 4],
  ["/i\\j", 5],
  ['/k"l', 6],
  ["/ ", 7],
  ["/m~0n", 8],
]

// RFC 6901 section 6: the same pointers as URI fragments.
const FRAGMENT_POINTERS: [string, unknown][] = [
  ["#", DOCUMENT],
  ["#/foo", ["bar", "baz"]],
  ["#/foo/0", "bar"],
  ["#/", 0],
  ["#/a~1b", 1],
  ["#/c%25d", 2],
  ["#/e%5Ef", 3],
  ["#/g%7Ch", 4],
  ["#/i%5Cj", 5],
  ["#/k%22l", 6],
  ["#/%20", 7],
  ["#/m~0n", 8],
]

describe("JSON Pointer (RFC 6901)", () => {
  it.each(STRING_POINTERS)("evaluates the string pointer %j", (pointer, value) => {
    expect(getPath(DOCUMENT, fromPointer(pointer))).toEqual(value)
  })

  it.each(FRAGMENT_POINTERS)("evaluates the fragment %j", (pointer, value) => {
    expect(getPath(DOCUMENT, fromPointer(pointer))).toEqual(value)
  })

  it.each(STRING_POINTERS.slice(1))("writes the path of %j back as the same pointer", (pointer) => {
    expect(toPointer(fromPointer(pointer))).toBe(pointer)
  })

  it.each(FRAGMENT_POINTERS)("encodes the path of %j as the RFC 3986 fragment", (fragment) => {
    expect(toFragmentPointer(fromPointer(fragment))).toBe(fragment)
  })

  it("escapes `~` before `/` and unescapes `~1` before `~0`", () => {
    expect(escapePointerToken("a~/b")).toBe("a~0~1b")
    expect(escapePointerToken("plain")).toBe("plain")
    expect(unescapePointerToken("~01")).toBe("~1")
    expect(unescapePointerToken("a~1b~0")).toBe("a/b~")
    expect(unescapePointerToken("plain")).toBe("plain")
  })

  it("prints numbers and the root", () => {
    expect(toPointer([])).toBe("")
    expect(toPointer(["paths", "/pets", 0])).toBe("/paths/~1pets/0")
    expect(toFragmentPointer(["components", "schemas", "a b"])).toBe("#/components/schemas/a%20b")
    expect(toFragmentPointer(["\u{1F600}", "é"])).toBe("#/%F0%9F%98%80/%C3%A9")
    expect(toFragmentPointer(["\uD800", "x\uDC00"])).toBe("#/%EF%BF%BD/x%EF%BF%BD")
  })

  it("reads a pointer without its leading slash, and keeps text that is not percent-encoded UTF-8", () => {
    expect(fromPointer("#foo")).toEqual(["foo"])
    expect(fromPointer("#/100%")).toEqual(["100%"])
    expect(fromPointer("/a%20b")).toEqual(["a%20b"])
  })
})

describe("URI fragments (RFC 3986)", () => {
  it("keeps the fragment characters and percent-encodes the others as UTF-8", () => {
    expect(toFragmentPointer(["paths", "/pets/{id}", "get"])).toBe("#/paths/~1pets~1%7Bid%7D/get")
    expect(toFragmentPointer(["a:b@c?d$e&f'g(h)i*j+k,l;m=n!o-p.q_r~s"])).toBe(
      "#/a:b@c?d$e&f'g(h)i*j+k,l;m=n!o-p.q_r~0s",
    )
    expect(toFragmentPointer(["#", "[x]", "é", "😀"])).toBe("#/%23/%5Bx%5D/%C3%A9/%F0%9F%98%80")
    expect(toFragmentPointer([])).toBe("#")
  })

  it("writes a lone surrogate as the replacement character", () => {
    expect(toFragmentPointer(["\ud800"])).toBe("#/%EF%BF%BD")
  })
})

describe("path patterns", () => {
  it("escapes `*` as `~2` besides the pointer escapes", () => {
    expect(escapePathKey("x-*/~")).toBe("x-~2~1~0")
    expect(unescapePathKey("x-~2~1~0")).toBe("x-*/~")
    expect(unescapePathKey("~02")).toBe("~2")
    expect(unescapePathKey("plain")).toBe("plain")
  })
})

describe("getPath and isPathPrefix", () => {
  it("reads own members and array elements only", () => {
    expect(getPath({ a: [{ b: 1 }] }, ["a", 0, "b"])).toBe(1)
    expect(getPath({ a: [{ b: 1 }] }, ["a", "0", "b"])).toBe(1)
    expect(getPath({ a: 1 }, ["a", "b"])).toBeUndefined()
    expect(getPath({}, ["toString"])).toBeUndefined()
    expect(getPath(null, ["a"])).toBeUndefined()
  })

  it("compares segments as strings", () => {
    expect(isPathPrefix(["a", 0], ["a", "0", "b"])).toBe(true)
    expect(isPathPrefix([], ["a"])).toBe(true)
    expect(isPathPrefix(["a", "b"], ["a"])).toBe(false)
    expect(isPathPrefix(["a", "c"], ["a", "b"])).toBe(false)
  })
})
