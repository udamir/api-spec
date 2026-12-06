// `stringify`'s `comments` and `keys`: each comment written at its place as yaml 2 writes the comments of its
// document model (and `parseDocument` reads them back there), and the key order of `keys`.

import { describe, expect, it } from "vite-plus/test"
import { parseDocument } from "../../src/document/index.ts"
import type { Path, YamlComment } from "../../src/emit/options.ts"
import { stringify } from "../../src/emit/stringify.ts"

const c = (path: Path, placement: YamlComment["placement"], text: string): YamlComment => ({ path, placement, text })

const write = (value: unknown, ...comments: YamlComment[]): string => stringify(value, { comments })

describe("stringify with comments", () => {
  it("writes a comment above a member or an item, at its indentation", () => {
    expect(write({ a: 1, b: { c: 2, d: 3 } }, c(["b"], "before", " b"), c(["b", "d"], "before", " d"))).toBe(
      "a: 1\n# b\nb:\n  c: 2\n  # d\n  d: 3\n",
    )
    expect(write({ l: ["x", "z"] }, c(["l", 0], "before", " first"), c(["l", 1], "before", " second"))).toBe(
      "l:\n  # first\n  - x\n  # second\n  - z\n",
    )
    expect(write([{ a: 1 }], c([0, "a"], "before", " c"))).toBe("- # c\n  a: 1\n")
    expect(write([["x"]], c([0, 0], "before", " c"))).toBe("- # c\n  - x\n")
  })

  it("writes empty comment lines as `#`, empty lines as empty rows and a gap below a comment above", () => {
    expect(write({ a: 1, b: 2 }, c(["b"], "before", " c\n\n \n d"))).toBe("a: 1\n# c\n\n#\n# d\nb: 2\n")
    expect(write({ a: 1, b: 2 }, c(["b"], "before", " c\n"))).toBe("a: 1\n# c\n\nb: 2\n")
  })

  it("writes a comment between a key and its value on the rows below the key", () => {
    expect(write({ a: "x" }, c(["a"], "key", " c"))).toBe("a:\n  # c\n  x\n")
    expect(write({ a: { b: 1 } }, c(["a"], "key", " c"))).toBe("a:\n  # c\n  b: 1\n")
    expect(write({ a: [1] }, c(["a"], "key", " c"))).toBe("a:\n  # c\n  - 1\n")
    expect(write({ a: {} }, c(["a"], "key", " c"), c(["a"], "after", " d"))).toBe("a:\n  # c\n  {} # d\n")
    expect(write({ a: "x\ny\n" }, c(["a"], "key", " c"))).toBe("a:\n  # c\n  |\n  x\n  y\n")
    expect(write({ a: "x" }, c(["a"], "key", " c"), c(["a"], "after", " d"))).toBe("a:\n  # c\n  x # d\n")
    expect(write([["x"]], c([0], "key", " c"))).toBe("# c\n- - x\n")
    expect(write(["x"], c([0], "before", " b"), c([0], "key", " k"), c([0], "key", " l"))).toBe("# b\n# k\n# l\n- x\n")
  })

  it("writes a comment after a scalar on its row, in a block scalar's header, below a collection", () => {
    expect(write({ a: "x", b: null }, c(["a"], "after", " c"), c(["b"], "after", " n"))).toBe("a: x # c\nb: null # n\n")
    expect(write({ a: "x\n" }, c(["a"], "after", " c\n d"))).toBe("a: | # c  d\n  x\n")
    expect(write(["x\n"], c([0], "after", " c"))).toBe("- | # c\n  x\n")
    expect(write({ a: "x" }, c(["a"], "after", " c\n d"))).toBe("a: x\n  # c\n  # d\n")
    expect(write(["x"], c([0], "after", " c\n d"))).toBe("- x\n  # c\n  # d\n")
    expect(write({ a: [], b: {} }, c(["a"], "after", " c"), c(["b"], "after", " d"))).toBe("a: [] # c\nb: {} # d\n")
    expect(write([{}], c([0], "after", " c"))).toBe("- {} # c\n")
    expect(write({ a: { b: 1 }, c: 2 }, c(["a"], "after", " end"))).toBe("a:\n  b: 1\n  # end\nc: 2\n")
    expect(write({ l: ["a"] }, c(["l"], "after", " end"))).toBe("l:\n  - a\n  # end\n")
    expect(write([{ a: 1 }], c([0], "after", " end"))).toBe("- a: 1\n  # end\n")
  })

  it("writes the document's comments above and below it", () => {
    expect(write({ a: 1 }, c([], "before", " doc"), c([], "after", " end"))).toBe("# doc\n\na: 1\n\n# end\n")
    expect(write("x", c([], "before", " doc"), c([], "after", " end"))).toBe("# doc\n\nx\n\n# end\n")
    expect(write({}, c([], "before", " doc"), c([], "after", " end"))).toBe("# doc\n\n{}\n\n# end\n")
    expect(write({ a: "x\n\n" }, c([], "after", " end"))).toBe("a: |+\n  x\n\n# end\n")
    expect(write({ a: 1 }, c([], "key", " top"))).toBe("# top\na: 1\n")
  })

  it("writes the comments of a long key, and skips empty texts and paths the value does not have", () => {
    const key = "k".repeat(1001)
    expect(write({ [key]: "v" }, c([key], "before", " b"), c([key], "after", " a"))).toBe(`# b\n? ${key}\n: v # a\n`)
    expect(write({ a: 1 }, c(["a"], "before", ""), c(["x", 0], "before", " gone"))).toBe("a: 1\n")
    expect(stringify({ a: 1 }, { comments: [] })).toBe("a: 1\n")
  })

  it("throws a TypeError for invalid comments", () => {
    const invalid = [
      "x",
      [{ path: [], placement: "inside", text: "c" }],
      [{ path: "a", placement: "before", text: "c" }],
      [{ path: [{}], placement: "before", text: "c" }],
      [{ path: [], placement: "before", text: 1 }],
    ]
    for (const comments of invalid) expect(() => stringify({}, { comments } as never)).toThrow(TypeError)
  })

  it("reads back from parseDocument where it wrote them", () => {
    const texts = [
      "# doc\n\na: 1 # one\n# above b\nb:\n  # lead\n  - x\n  - z # why\n  # end of b\nc:\n  # key\n  text\n\n# end\n",
      "- a: 1\n  # end of item\n- | # header\n  block\n",
    ]
    for (const text of texts) {
      const document = parseDocument(text, { comments: true })
      expect(stringify(document.data, { comments: document.comments })).toBe(text)
    }
  })
})

const descending = (object: object): readonly string[] => Object.keys(object).toSorted().toReversed()

describe("stringify with keys", () => {
  it("writes the listed keys first, the others after in their order", () => {
    const value = { b: 1, a: { w: 1, x: 2 }, c: [{ q: 1, p: 2 }] }
    expect(stringify(value, { keys: descending })).toBe("c:\n  - q: 1\n    p: 2\nb: 1\na:\n  x: 2\n  w: 1\n")
    expect(stringify(value, { keys: () => ["a", "zz", "a"] })).toBe(
      "a:\n  w: 1\n  x: 2\nb: 1\nc:\n  - q: 1\n    p: 2\n",
    )
    expect(stringify(value, { keys: () => [] })).toBe(stringify(value))
    expect(stringify(value, { keys: () => ["zz"] })).toBe(stringify(value))
  })

  it("gives each mapping's path, parents first", () => {
    const paths: string[] = []
    stringify({ a: [{ b: { c: 1 } }], d: {} }, { keys: (_, path) => (paths.push(JSON.stringify(path)), []) })
    expect(paths).toEqual(["[]", '["a",0]', '["a",0,"b"]', '["d"]'])
  })

  it("throws a TypeError for an invalid option or result", () => {
    expect(() => stringify({ a: 1 }, { keys: "a" } as never)).toThrow(TypeError)
    expect(() => stringify({ a: 1 }, { keys: () => "a" } as never)).toThrow(TypeError)
  })
})
