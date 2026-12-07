// Redocly's positions (the byte parity with Redocly CLI on its e2e fixtures and the corpus is checked through the
// command line's Redocly dialect).

import { describe, expect, it } from "vite-plus/test"

import { redoclyLocator } from "../../src/parse/redocly-locate.ts"

const YAML = [
  "openapi: 3.0.0",
  "info:",
  "  title: T",
  "paths:",
  "  /ab:",
  "    get:",
  "      tags: [x, y]",
  "  /c:",
  "  /d%20e: {}",
  "alias: *anchor",
  "",
].join("\n")

const at = (line: number, col: number, endLine: number, endCol: number) => ({
  start: { line, col },
  end: { line: endLine, col: endCol },
})

describe("redoclyLocator", () => {
  const locate = redoclyLocator(YAML)

  it("gives the node of a path: a block mapping from its first key to its last value", () => {
    expect(locate(["info"], false)).toEqual(at(3, 3, 3, 11))
    expect(locate(["info", "title"], false)).toEqual(at(3, 10, 3, 11))
    expect(locate([], true)).toEqual(at(1, 1, 10, 16))
  })

  it("reports on the key of a mapping, on the item of a sequence", () => {
    expect(locate(["info"], true)).toEqual(at(2, 1, 2, 5))
    expect(locate(["paths", "/ab", "get", "tags", 1], true)).toEqual(at(7, 17, 7, 18))
  })

  it("stops at the deepest existing node", () => {
    expect(locate(["info", "missing"], true)).toEqual(at(2, 1, 2, 5))
    expect(locate(["paths", "/ab", "get", "tags", 5], false)).toEqual(at(7, 13, 7, 19))
    expect(locate(["paths", "/c", "get"], true)).toEqual(at(8, 3, 8, 6))
    expect(locate(["alias", "x"], false)).toEqual(at(10, 9, 10, 14))
    expect(locate(["info", "title", "x", ""], false)).toEqual(at(3, 10, 3, 11))
  })

  it("percent-decodes segments as Redocly's pointers do", () => {
    expect(locate(["paths", "/d%20e"], true)).toEqual(locate(["paths"], true))
    expect(locate(["paths", "/d%e"], true)).toEqual(locate(["paths"], true))
  })

  it("is 1:1 for an empty document and skips a carriage return after a line break", () => {
    expect(redoclyLocator("")([], false)).toEqual(at(1, 1, 1, 1))
    expect(redoclyLocator("a: 1\n\rb: 2\n")(["b"], false)).toEqual(at(2, 4, 2, 5))
  })

  it("throws as Redocly does on the key of a root an explicit tag constructed", () => {
    // `!!js/regexp` makes a RegExp the root, which has no parent member: Redocly reads `kind` of undefined
    expect(() => redoclyLocator("!!js/regexp /a/\n")([], true)).toThrow(TypeError)
    expect(redoclyLocator("!!js/regexp /a/\n")([], false)).toEqual(at(1, 2, 1, 17))
  })
})
