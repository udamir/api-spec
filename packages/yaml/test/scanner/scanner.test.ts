// The event parser's contract beyond the suite's notation: spans, values, properties, comments, errors (code, span,
// message with line and column) and the token queue's growth.

import { describe, expect, it } from "vite-plus/test"
import { LineIndex, YamlSyntaxError } from "../../src/scanner/error.ts"
import { ALIAS_EVENT, SCALAR_EVENT } from "../../src/scanner/event-state.ts"
import type { EventState } from "../../src/scanner/event-state.ts"
import { comments, createParser, nextEvent } from "../../src/scanner/parser.ts"
import { KEY, SCALAR, TokenQueue } from "../../src/scanner/tokens.ts"
import { eventLines } from "./event-text.ts"

interface Seen {
  kind: number
  start: number
  end: number
  value?: string
  anchor?: string
  tag?: string
}

const events = (text: string): Seen[] => {
  const p: EventState = createParser(text)
  const seen: Seen[] = []
  for (let kind = nextEvent(p); kind !== 0; kind = nextEvent(p)) {
    const event: Seen = { kind, start: p.start, end: p.end }
    if (kind === SCALAR_EVENT) event.value = p.value()
    const anchor = p.anchor()
    if (anchor !== undefined) event.anchor = anchor
    if (p.tag !== undefined) event.tag = p.tag
    seen.push(event)
  }
  return seen
}

const error = (text: string): YamlSyntaxError => {
  try {
    eventLines(text)
  } catch (caught) {
    if (caught instanceof YamlSyntaxError) return caught
    throw caught
  }
  throw new Error(`no error for ${JSON.stringify(text)}`)
}

describe("events", () => {
  it("give scalar values as spans or built strings, with their source spans", () => {
    const scalars = events("a: b c\n\"d\\te\": 'f''g'\nh: |\n  i\n").filter((event) => event.kind === SCALAR_EVENT)
    expect(scalars).toEqual([
      { kind: SCALAR_EVENT, start: 0, end: 1, value: "a" },
      { kind: SCALAR_EVENT, start: 3, end: 6, value: "b c" },
      { kind: SCALAR_EVENT, start: 7, end: 13, value: "d\te" },
      { kind: SCALAR_EVENT, start: 15, end: 21, value: "f'g" },
      { kind: SCALAR_EVENT, start: 22, end: 23, value: "h" },
      { kind: SCALAR_EVENT, start: 25, end: 30, value: "i\n" },
    ])
  })

  it("carry anchors, tags and alias names; a node's span starts at its first property", () => {
    const seen = events("- !!str &a x\n- *a\n- &b\n")
    expect(seen.filter((event) => event.kind === SCALAR_EVENT || event.kind === ALIAS_EVENT)).toEqual([
      { kind: SCALAR_EVENT, start: 2, end: 12, value: "x", anchor: "a", tag: "tag:yaml.org,2002:str" },
      { kind: ALIAS_EVENT, start: 15, end: 17, anchor: "a" },
      { kind: SCALAR_EVENT, start: 20, end: 22, value: "", anchor: "b" },
    ])
  })

  it("skip a byte order mark and read CRLF line breaks", () => {
    expect(eventLines("\ufeffa: |\r\n  b\r\n  c\r\n")).toContain("=VAL |b\\nc\\n")
  })

  it("record comment spans when asked", () => {
    const text = "# one\na: b # two\n"
    const p = createParser(text, { comments: true })
    while (nextEvent(p) !== 0);
    const spans = comments(p)
    expect(spans).toEqual([0, 5, 11, 16])
    expect(comments(createParser(text))).toEqual([])
  })

  it("read a flow collection's end on a line at or below its block's indentation and record where", () => {
    const text = "a:\n  b: {\n    c: [1,\n  2\n  ]\n }\nd: [\n]\n"
    const p = createParser(text)
    expect(() => {
      while (nextEvent(p) !== 0);
    }).toThrow("a flow collection's line must be indented more than its block")
    const lenient = "a:\n  b: {\n    c: [1,\n   2\n  ]\n }\nd: [\n]\n"
    const q = createParser(lenient)
    while (nextEvent(q) !== 0);
    expect(q.s.looseFlowEnds).toEqual([lenient.indexOf("  ]") + 2, lenient.indexOf(" }") + 1, lenient.length - 2])
    expect(eventLines(lenient)).toContain("=VAL :d")
    expect(createParser("a: [\n  ]\n").s.looseFlowEnds).toBeUndefined()
  })

  it("stop after the stream's end", () => {
    const p = createParser("")
    expect([nextEvent(p), nextEvent(p), nextEvent(p), nextEvent(p)]).toEqual([1, 2, 0, 0])
  })
})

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

describe("token queue", () => {
  it("grows when an insertion finds it full and keeps the tokens in order", () => {
    const queue = new TokenQueue()
    for (let i = 0; i < 64; i++) queue.push(SCALAR, i, i + 1)
    queue.insert(10, KEY, 10, 10)
    expect(queue.tail - queue.head).toBe(65)
    expect([queue.kind[10], queue.start[11], queue.start[64]]).toEqual([KEY, 10, 63])
  })
})
