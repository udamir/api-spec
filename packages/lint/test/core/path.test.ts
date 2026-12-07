import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import {
  escapePathKey,
  escapePointerToken,
  fromPointer,
  getPath,
  isPathPrefix,
  pathToPointer,
  printDotPath,
  toFragmentPointer,
  toPointer,
  unescapePathKey,
  unescapePointerToken,
} from "../../src/core/path.ts"

const require = createRequire(import.meta.url)
const stoplightJson = require("@stoplight/json") as { pathToPointer(path: readonly (string | number)[]): string }

describe("pointers", () => {
  it("escapes and unescapes tokens", () => {
    expect(escapePointerToken("a/b~c")).toBe("a~1b~0c")
    expect(escapePointerToken("plain")).toBe("plain")
    expect(unescapePointerToken("a~1b~0c")).toBe("a/b~c")
    expect(unescapePointerToken("plain")).toBe("plain")
  })

  it("escapes and unescapes path-tree key names (a literal star is ~2)", () => {
    expect(escapePathKey("a/b~c*")).toBe("a~1b~0c~2")
    expect(escapePathKey("plain")).toBe("plain")
    expect(unescapePathKey("a~1b~0c~2")).toBe("a/b~c*")
    expect(unescapePathKey("~02")).toBe("~2")
    expect(unescapePathKey("plain")).toBe("plain")
  })

  it("converts paths and pointers", () => {
    expect(toPointer([])).toBe("")
    expect(toPointer(["paths", "/pets", 0])).toBe("/paths/~1pets/0")
    expect(fromPointer("")).toEqual([])
    expect(fromPointer("#")).toEqual([])
    expect(fromPointer("/paths/~1pets/0")).toEqual(["paths", "/pets", "0"])
    expect(fromPointer("#/paths/~1pets%7Bid%7D")).toEqual(["paths", "/pets{id}"])
    expect(fromPointer("#/bad%E0%A4%A")).toEqual(["bad%E0%A4%A"])
    expect(fromPointer("#paths")).toEqual(["paths"])
  })

  it("prints Spectral fragment pointers", () => {
    expect(toFragmentPointer([])).toBe("#")
    expect(toFragmentPointer(["paths", "/a b#c", 1])).toBe("#/paths/~1a%20b%23c/1")
  })

  it("prints URI fragment pointers as @stoplight/json does", () => {
    const paths: (string | number)[][] = [
      [],
      ["paths", "/pets/{id}", "get"],
      ["a~1b", "c~0d", "~01", "a/b~c"],
      [0, "1", "x y", "é", "😀", "–", "#frag", "a?b=c&d", "%", "{}", "[0]", "$ref", "a:b", "'q'", '"dq"'],
      ["ABCXYZ", "abcxyz", "0123456789", "_.!~*'()-", "\ud800"],
    ]
    for (const path of paths) expect(pathToPointer(path)).toBe(stoplightJson.pathToPointer(path))
    expect(pathToPointer(["$", "a:b", "{x}"])).toBe("#/%24/a%3Ab/%7Bx%7D")
  })

  it("reads values by path", () => {
    const doc = { a: [{ b: 1 }] }
    expect(getPath(doc, ["a", 0, "b"])).toBe(1)
    expect(getPath(doc, ["a", "1"])).toBeUndefined()
    expect(getPath(doc, ["a", 0, "b", "c"])).toBeUndefined()
    expect(getPath(doc, [])).toBe(doc)
  })

  it("compares prefixes", () => {
    expect(isPathPrefix(["a", 0], ["a", "0", "b"])).toBe(true)
    expect(isPathPrefix(["a", 1], ["a", "0"])).toBe(false)
    expect(isPathPrefix(["a", "b", "c"], ["a"])).toBe(false)
  })

  it("prints dot paths like Spectral", () => {
    expect(printDotPath(["paths", "/pets", "get", "responses", "200", 0, "", "a b"])).toBe(
      "paths./pets.get.responses[200][0]['']['a b']",
    )
    expect(printDotPath(["a~1b"])).toBe("a/b")
    expect(printDotPath([])).toBe("")
  })
})
