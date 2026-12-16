// The event parser's contract beyond the suite's notation: spans, values, properties and comments.

import { describe, expect, it } from "vite-plus/test"
import { ALIAS_EVENT, SCALAR_EVENT } from "../../../src/scanner/events/state.ts"
import type { EventState } from "../../../src/scanner/events/state.ts"
import { comments, createParser, nextEvent } from "../../../src/scanner/events/parser.ts"
import { eventLines } from "../event-text.ts"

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
