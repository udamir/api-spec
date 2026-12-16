// `parseDocument`: data, issues with codes and spans, `locate` by path, the duplicate-key policies, aliases and
// anchors, merge keys, tags, documents, and the JSON model (aspec's CLI's strict mode) with its warnings.

import { describe, expect, it } from "vite-plus/test"
import { parseDocument, type DocumentOptions, type YamlDocument } from "../../src/document/index.ts"
import type { Span } from "../../src/scanner/input/syntax-error.ts"

const codes = (document: YamlDocument): string[] => [
  ...document.errors.map((issue) => `E:${issue.code}`),
  ...document.warnings.map((issue) => `W:${issue.code}`),
]

/** A span as `line:column-endLine:endColumn`. */
const at = (span: Span | undefined): string =>
  span === undefined ? "none" : `${span.line}:${span.column}-${span.endLine}:${span.endColumn}`

const strict = (text: string): YamlDocument => parseDocument(text, { jsonModel: true, duplicateKeys: "first" })

describe("parseDocument: data and locate", () => {
  it("reads the data parse reads, and never throws", () => {
    const document = parseDocument("a: 1\nb: [x, 'y', \"z\"]\nc: {d: true}\n")
    expect(document.data).toEqual({ a: 1, b: ["x", "y", "z"], c: { d: true } })
    expect(document.errors).toEqual([])
    expect(document.warnings).toEqual([])
    expect(document.comments).toEqual([])
    expect(parseDocument("").data).toBeNull()
    expect(parseDocument("- [").errors.map((issue) => issue.code)).toEqual(["unclosed-flow"])
  })

  it("locates nodes and keys by path", () => {
    const document = parseDocument('a:\n  b: [1, x]\n  e:\nc: "s"\n? k\n')
    expect(at(document.locate([]))).toBe("1:1-6:1")
    expect(at(document.locate(["a", "b", 1]))).toBe("2:10-2:11")
    expect(at(document.locate(["a", "b", "1"]))).toBe("2:10-2:11")
    expect(at(document.locate(["c"]))).toBe("4:4-4:7")
    expect(at(document.locate(["c"], { key: true }))).toBe("4:1-4:2")
    expect(at(document.locate(["a", "e"]))).toBe("3:5-3:5")
    expect(at(document.locate(["k"]))).toBe("5:3-5:4")
    expect(document.locate(["k"], { key: true })).toEqual(document.locate(["k"]))
    expect(document.locate([], { key: true })).toBeUndefined()
    expect(document.locate(["a", "b", 2])).toBeUndefined()
    expect(document.locate(["a", "b", "x"])).toBeUndefined()
    expect(document.locate(["a", "b", 0.5])).toBeUndefined()
    expect(document.locate(["missing"])).toBeUndefined()
    expect(document.locate(["c", "deeper"])).toBeUndefined()
    expect(parseDocument("").locate([])).toBeUndefined()
  })

  it("gives offsets, lines and columns", () => {
    expect(parseDocument("a:\n  - x\n").locate(["a", 0])).toEqual({
      start: 7,
      end: 8,
      line: 2,
      column: 5,
      endLine: 2,
      endColumn: 6,
    })
  })

  it("indexes wide containers on lookup", () => {
    const keys = Array.from({ length: 20 }, (_, i) => `k${i}: ${i}`).join("\n")
    const map = parseDocument(`${keys}\n`)
    expect(at(map.locate(["k19"]))).toBe("20:6-20:8")
    expect(at(map.locate(["k3"]))).toBe("4:5-4:6")
    expect(map.locate(["k20"])).toBeUndefined()
    const items = Array.from({ length: 20 }, (_, i) => `- ${i}`).join("\n")
    const seq = parseDocument(`${items}\n`)
    expect(at(seq.locate([19]))).toBe("20:3-20:5")
    expect(at(seq.locate(["2"]))).toBe("3:3-3:4")
    expect(seq.locate(["x"])).toBeUndefined()
    expect(seq.locate([20])).toBeUndefined()
    const repeated = parseDocument(`${keys}\nk3: again\n`, { duplicateKeys: "last" })
    expect(at(repeated.locate(["k3"]))).toBe("21:5-21:10")
    expect(at(repeated.locate(["k4"]))).toBe("5:5-5:6")
  })

  it("follows aliases to the anchored node", () => {
    const document = parseDocument("a: &x\n  b: [1]\nc: *x\nd: *x\n")
    const data = document.data as Record<string, unknown>
    expect(data["c"]).toBe(data["a"])
    expect(at(document.locate(["c"]))).toBe("3:4-3:6")
    expect(at(document.locate(["c", "b", 0]))).toBe("2:7-2:8")
    expect(document.errors).toEqual([])
  })

  it("starts a node after its properties and ends a block collection with its last entry", () => {
    const document = parseDocument("a: !!str &t\n  text\nb: &m\n  c: 1 # note\n  # more\nd: |\n  x\n\ne: -\n")
    expect(at(document.locate(["a"]))).toBe("2:3-2:7")
    expect(at(document.locate(["b"]))).toBe("4:3-5:1")
    expect(at(document.locate(["d"]))).toBe("6:4-8:1")
  })
})

describe("parseDocument: issues", () => {
  it("reports the first syntax error with its span and ends the document there", () => {
    const document = parseDocument("a: 1\nb: [2\n")
    expect(document.data).toBeNull()
    expect(document.errors).toHaveLength(1)
    expect(document.errors[0]).toMatchObject({ code: "unclosed-flow", message: "a flow collection is not closed" })
    expect(document.errors[0]?.span.line).toBe(3)
  })

  it("keeps the first value of a repeated key, or the last, with the earlier definitions", () => {
    const text = "a: 1\nb: 2\na: 3\na: 4\n"
    const error = parseDocument(text)
    expect(error.data).toEqual({ a: 1, b: 2 })
    expect(codes(error)).toEqual(["E:duplicate-key", "E:duplicate-key"])
    expect(error.errors[1]?.related?.map((span) => span.line)).toEqual([1, 3])
    const first = parseDocument(text, { duplicateKeys: "first" })
    expect(codes(first)).toEqual(["W:duplicate-key", "W:duplicate-key"])
    const last = parseDocument(text, { duplicateKeys: "last" })
    expect(last.data).toEqual({ a: 4, b: 2 })
    expect(at(last.locate(["a"]))).toBe("4:4-4:5")
  })

  it("reads aliases and reports undefined ones", () => {
    const document = parseDocument("a: *nope\nb: &n 1\nc: *n\n*n : key\n*nope : x\n")
    expect(document.data).toEqual({ a: null, b: 1, c: 1, "1": "key" })
    expect(codes(document)).toEqual(["E:undefined-alias", "E:undefined-alias"])
    expect(codes(parseDocument("a: &m {x: 1}\n*m : 2\n"))).toEqual(["E:complex-key"])
    expect(codes(parseDocument("a: &n ~\n*n : 2\n"))).toEqual([])
    expect(parseDocument("a: &n ~\n*n : 2\n").data).toEqual({ a: null, "": 2 })
  })

  it("drops a member whose key is a collection", () => {
    const document = parseDocument("? [a]\n: 1\nb: 2\n? {c: d}\n")
    expect(document.data).toEqual({ b: 2 })
    expect(codes(document)).toEqual(["E:complex-key", "E:complex-key"])
    expect(at(document.errors[0]?.span)).toBe("1:3-1:6")
  })

  it("merges with `<<` when asked, and reports what cannot merge", () => {
    const text =
      "base: &b {x: 1, y: 2}\nm:\n  <<: *b\n  y: 3\nn:\n  <<: [*b, {z: 4}]\nbad:\n  <<: 5\nworse:\n  <<: [1]\n"
    const document = parseDocument(text, { merge: true })
    expect(document.data).toMatchObject({ m: { x: 1, y: 3 }, n: { x: 1, y: 2, z: 4 } })
    expect(codes(document)).toEqual(["E:invalid-merge", "E:invalid-merge"])
    expect(at(document.errors[0]?.span)).toBe("8:3-8:5")
    expect(parseDocument("a:\n  <<: {x: 1}\n", { merge: true }).data).toEqual({ a: { x: 1 } })
    expect(parseDocument("%YAML 1.1\n---\na: {<<: {x: 1}}\n").data).toEqual({ a: { x: 1 } })
    expect(parseDocument("a: {<<: {x: 1}}\n").data).toEqual({ a: { "<<": { x: 1 } } })
  })

  it("types tagged scalars and reports unknown tags and values that do not fit their tag", () => {
    const document = parseDocument("a: !!str 1\nb: !foo 2\nc: !!int x\nd: !!float 1\n! e: f\n!!int 3: g\n")
    expect(document.data).toEqual({ a: "1", b: "2", c: "x", d: 1, e: "f", "3": "g" })
    expect(codes(document)).toEqual(["E:invalid-tagged-value", "W:unknown-tag"])
    expect(document.errors[0]?.message).toBe("'x' is not a valid int")
    expect(parseDocument("a: !x &y 1\nb: *y\n").data).toEqual({ a: "1", b: "1" })
    expect(parseDocument("&k a: 1\n").data).toEqual({ a: 1 })
  })

  it("reads 1.1 types by `%YAML` or `schema`", () => {
    expect(parseDocument("%YAML 1.1\n---\na: yes\n").data).toEqual({ a: true })
    expect(parseDocument("a: yes\n", { schema: "yaml-1.1" }).data).toEqual({ a: true })
    expect(parseDocument("%YAML 1.1\n---\na: yes\n", { schema: "core" }).data).toEqual({ a: "yes" })
  })

  it("reports a second document on its root, and only that", () => {
    const explicit = parseDocument("a: 1\n---\nb: 2\nc: [3\n---\n")
    expect(codes(explicit)).toEqual(["E:extra-document"])
    expect(at(explicit.errors[0]?.span)).toBe("3:1-3:1")
    expect(explicit.data).toEqual({ a: 1 })
    expect(at(parseDocument("a\n---\n").errors[0]?.span)).toBe("2:4-2:4")
    expect(at(parseDocument("a\n--- [\n").errors[0]?.span)).toBe("2:5-2:5")
    expect(at(parseDocument("a\n---\n!<%> x\n").errors[0]?.span)).toBe("2:4-2:4")
    expect(at(parseDocument("a\n...\n# c\n...\n").errors[0]?.span)).toBe("4:1-4:1")
    expect(codes(parseDocument("a\n...\n# c\n"))).toEqual([])
    expect(codes(parseDocument("...\na: 1\n"))).toEqual(["E:extra-document"])
    expect(at(parseDocument("# c\n...\n").locate([]))).toBe("2:1-2:1")
    expect(parseDocument("# c\n...\n").data).toBeNull()
  })
})

const templates = (text: string, options?: DocumentOptions): string[] =>
  parseDocument(text, { jsonModel: true, duplicateKeys: "first", ...options }).warnings.map((issue) => issue.code)

describe("parseDocument: the JSON model", () => {
  it("warns on what JSON cannot hold, in aspec's CLI's order", () => {
    expect(templates("a: &x 1\nb: *x\n")).toEqual(["anchor", "alias"])
    expect(templates("a: !foo x\n")).toEqual(["tag"])
    expect(templates("a: !!binary aGVsbG8=\nb: !!timestamp 2026-01-01\n")).toEqual(["tag", "tag"])
    expect(templates("a: !!str 1\n")).toEqual([])
    expect(templates("a: .inf\nb: -.Inf\nc: .nan\nd: 1e400\n")).toEqual([
      "non-finite-number",
      "non-finite-number",
      "non-finite-number",
      "non-finite-number",
    ])
    expect(templates("a: 9007199254740993\nb: 9007199254740992\nc: 33251957256157350\nd: +0012\n")).toEqual([
      "inexact-integer",
    ])
    expect(templates("1: x\ntrue: y\n")).toEqual(["non-string-key", "non-string-key"])
    expect(templates("? [a]\n: 1\n")).toEqual(["complex-key"])
    expect(templates("&k a: 1\n*k : 2\n")).toEqual(["anchor", "alias"])
    expect(templates("&a [x]: 1\n")).toEqual(["complex-key"])
    expect(templates("a: 1\nb: 2\na: 3\na: 4\n")).toEqual(["duplicate-key", "duplicate-key"])
  })

  it("reads values by the YAML 1.2 core schema; aliases are null", () => {
    const document = strict(
      "200: ok\n~: n\na: !!int abc\nb: !!float 1\nc: !!bool yes\nd: !!null x\ne: !!null ~\nf: !!int 0x1F\ng: !!float 1.5\n" +
        "h: !!bool true\ni: !!binary x\nj: &x 1\nk: *x\nl: !!omap [{m: 1}]\n",
    )
    expect(document.data).toEqual({
      "200": "ok",
      "~": "n",
      a: "abc",
      b: "1",
      c: "yes",
      d: "x",
      e: null,
      f: 31,
      g: 1.5,
      h: true,
      i: null,
      j: 1,
      k: null,
      l: [null],
    })
    expect(document.locate(["l", 0])).toBeUndefined()
    expect(strict("? \n: 1\n").data).toEqual({ "": 1 })
    expect(strict("__proto__: {x: 1}\nconstructor: 2\n").data).toEqual(
      JSON.parse('{"__proto__": {"x": 1}, "constructor": 2}'),
    )
  })

  it("limits nesting to 256 levels: the node deeper is null and nothing in it is read", () => {
    const deep = `${"[".repeat(258)}&a x${"]".repeat(258)}\n`
    const document = strict(deep)
    expect(document.warnings.map((issue) => issue.code)).toEqual(["too-deep"])
    expect(at(document.warnings[0]?.span)).toBe("1:258-1:264")
    const scalar = strict(`${"[".repeat(257)}x${"]".repeat(257)}\n`)
    expect(scalar.warnings.map((issue) => issue.code)).toEqual(["too-deep"])
    expect(strict(`${"[".repeat(257)}*x${"]".repeat(257)}\n`).warnings.map((issue) => issue.code)).toEqual(["alias"])
  })

  it("reports merge-conflict marker lines before reading", () => {
    const document = strict("a: 1\n<<<<<<< ours\nb: 2\n=======\nb: 3\n>>>>>>> theirs\n")
    expect(document.data).toBeNull()
    expect(document.errors.map((issue) => `${issue.code} ${at(issue.span)}`)).toEqual([
      "conflict-marker 2:1-2:8",
      "conflict-marker 4:1-4:8",
      "conflict-marker 6:1-6:8",
    ])
    expect(strict('a: "<<<<<<< x"\n|||||||\n=======x\n').errors.map((issue) => at(issue.span))).toEqual(["2:1-2:8"])
    expect(parseDocument("a: |\n  =======\n").errors).toEqual([])
  })
})
