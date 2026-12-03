import { describe, expect, it } from "vite-plus/test"
import {
  escapePointerToken,
  fromPointer,
  getPath,
  isPathPrefix,
  printDotPath,
  toFragmentPointer,
  toPointer,
  unescapePointerToken,
} from "./path.ts"

describe("pointers", () => {
  it("escapes and unescapes tokens", () => {
    expect(escapePointerToken("a/b~c")).toBe("a~1b~0c")
    expect(escapePointerToken("plain")).toBe("plain")
    expect(unescapePointerToken("a~1b~0c")).toBe("a/b~c")
    expect(unescapePointerToken("plain")).toBe("plain")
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
