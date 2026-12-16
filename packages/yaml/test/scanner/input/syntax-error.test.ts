// The scanner's positions and syntax error: a code, a span with lines and columns, a message ending with the
// position, and the line index that maps offsets to lines.

import { describe, expect, it } from "vite-plus/test"
import { LineIndex, YamlSyntaxError } from "../../../src/scanner/input/syntax-error.ts"
import { eventLines } from "../event-text.ts"

const error = (text: string): YamlSyntaxError => {
  try {
    eventLines(text)
  } catch (caught) {
    if (caught instanceof YamlSyntaxError) return caught
    throw caught
  }
  throw new Error(`no error for ${JSON.stringify(text)}`)
}

describe("syntax errors", () => {
  it("have a code, a span with lines and columns, and a message ending with the position", () => {
    const caught = error('a: 1\r\nb: "x\\q"\n')
    expect(caught).toBeInstanceOf(SyntaxError)
    expect(caught.name).toBe("YamlSyntaxError")
    expect(caught.code).toBe("invalid-escape")
    expect(caught.span).toEqual({ start: 11, end: 13, line: 2, column: 6, endLine: 2, endColumn: 8 })
    expect(caught.message).toBe("an invalid escape in a double-quoted scalar at line 2, column 6")
  })

  it.each([
    ["key: v\nfoo\n", "missing-colon", 2, 1],
    ["a: b: c\n", "unexpected-indicator", 1, 5],
    ["x: &a b: c\n", "unexpected-indicator", 1, 8],
    ["-\ta: b\n", "unexpected-indicator", 1, 3],
    ["-\t[a]: b\n", "unexpected-indicator", 1, 3],
    ['"unclosed\n', "unterminated-scalar", 1, 1],
    ["a:\n\tb: c\n", "tab-indentation", 2, 1],
    ["[a, b\n", "unclosed-flow", 2, 1],
    ["]\n", "unexpected-character", 1, 1],
    ["- !e!x y\n", "undefined-tag-handle", 1, 3],
    ["%YAML 2.0\n---\n", "unsupported-version", 1, 1],
    ["a\n...\n%YAML 1.2\n%YAML 1.2\n---\n", "duplicate-directive", 4, 1],
    ["&a &b x\n", "duplicate-anchor", 1, 4],
    ["!a !b x\n", "duplicate-tag", 1, 4],
    ["- !<x\n", "invalid-tag", 1, 3],
    ["- !%zz x\n", "invalid-tag", 1, 3],
    ['"a\\', "invalid-escape", 1, 3],
  ])("%j: %s at %i:%i", (text, code, line, column) => {
    const caught = error(text)
    expect([caught.code, caught.span.line, caught.span.column]).toEqual([code, line, column])
  })
})

describe("line index", () => {
  it("maps offsets to lines after \\n, \\r\\n and \\r", () => {
    const index = new LineIndex("a\nb\r\nc\rd")
    expect([0, 2, 5, 7, 8].map((offset) => index.position(offset))).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [4, 2],
    ])
  })
})
