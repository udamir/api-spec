// YAML documents, from the YAML 1.2.2 specification (core schema, block and flow styles, anchors and aliases, line
// breaks) plus merge keys, and lint's location convention: a node spans from its first to its last character.

import { describe, expect, it } from "vite-plus/test"
import type { JsonPath, Range } from "../../src/core/index.ts"
import { parseJson, parseYaml } from "../../src/parse/index.ts"

const r = (line: number, character: number, endLine: number, endCharacter: number): Range => ({
  start: { line, character },
  end: { line: endLine, character: endCharacter },
})

const rangeAt = (text: string, path: JsonPath, closest = false): Range | undefined =>
  parseYaml(text, "/api.yaml").locate(path, closest)?.range

const keyAt = (text: string, path: JsonPath, closest = false): Range | undefined =>
  parseYaml(text, "/api.yaml").locateKey(path, closest)?.range

const duplicate = (key: string): string =>
  `Duplicate key "${key}": a key may appear once in a mapping, the last value is used`

const messages = (text: string): [string, number, JsonPath, Range][] =>
  parseYaml(text, "/api.yaml").diagnostics.map((result) => [result.message, result.severity, result.path, result.range])

describe("parseYaml: data", () => {
  it("types plain scalars by the core schema and keeps quoted ones as strings", () => {
    const text = [
      "a: null",
      "b: ~",
      "c:",
      "d: true",
      "e: False",
      "f: 12",
      "g: 0x1F",
      "h: 0o17",
      "i: -1.5e3",
      "j: .inf",
      "k: yes",
      "l: '12'",
      'm: "a\\tb"',
      "n: 2026-12-16",
      "o: 010",
    ].join("\n")
    expect(parseYaml(text, null).data).toEqual({
      a: null,
      b: null,
      c: null,
      d: true,
      e: false,
      f: 12,
      g: 31,
      h: 15,
      i: -1500,
      j: Infinity,
      k: "yes",
      l: "12",
      m: "a\tb",
      n: "2026-12-16",
      o: 10,
    })
    expect(Number.isNaN((parseYaml("x: .nan", null).data as { x: number }).x)).toBe(true)
  })

  it("reads block and flow collections, literal and folded scalars", () => {
    const text = "list:\n  - a\n  - [b, {c: d}]\nlit: |\n  one\n  two\nfold: >-\n  one\n  two\nplain: one\n  two\n"
    expect(parseYaml(text, null).data).toEqual({
      list: ["a", ["b", { c: "d" }]],
      lit: "one\ntwo\n",
      fold: "one two",
      plain: "one two",
    })
  })

  it("reads an alias as the anchored value itself", () => {
    const doc = parseYaml("a: &x {b: [1]}\nc: *x\n", null)
    const data = doc.data as { a: object; c: object }
    expect(data.c).toBe(data.a)
    expect(doc.diagnostics).toEqual([])
  })

  it("applies merge keys: a mapping or a sequence of mappings, explicit members win", () => {
    const text = "base: &b {x: 1, y: 2}\nmore: &m {z: 3}\none:\n  <<: *b\n  y: 9\ntwo:\n  <<: [*b, *m]\n"
    const data = parseYaml(text, null).data as Record<string, unknown>
    expect(data["one"]).toEqual({ x: 1, y: 9 })
    expect(data["two"]).toEqual({ x: 1, y: 2, z: 3 })
    expect(parseYaml("'<<': 1\n", null).data).toEqual({ "<<": 1 })
    const first = parseYaml("a: &a {x: 1}\nb: &b {x: 2, y: 2}\nm:\n  <<: [*a, *b]\n", null).data
    expect(first).toMatchObject({ m: { x: 1, y: 2 } })
  })

  it("keeps the last value of a repeated key and reports each repetition as an error", () => {
    const text = "a: 1\na: 2\nb:\n  c: 1\n  'c': 2\na: 3\n"
    expect(parseYaml(text, "/api.yaml").data).toEqual({ a: 3, b: { c: 2 } })
    expect(messages(text)).toEqual([
      [duplicate("a"), 0, ["a"], r(1, 0, 1, 1)],
      [duplicate("c"), 0, ["b", "c"], r(4, 2, 4, 5)],
      [duplicate("a"), 0, ["a"], r(5, 0, 5, 1)],
    ])
    expect(messages("&k a: 1\n*k : 2\na: 3\n")[0]?.slice(0, 3)).toEqual([duplicate("*k"), 0, ["*k"]])
  })

  it("reads an empty document, a document of comments and a member without a value as null", () => {
    for (const text of ["", "\n\n", "# only a comment\n# and another\n"]) {
      const doc = parseYaml(text, null)
      expect(doc.data).toBeNull()
      expect(doc.diagnostics).toEqual([])
      expect(doc.locate([], true)).toBeUndefined()
      expect(doc.locateKey([], true)).toBeUndefined()
    }
    expect(rangeAt("a:\nb: 1\n", ["a"])).toEqual(r(0, 2, 0, 2))
  })

  it("accepts tabs as separation inside a line", () => {
    expect(parseYaml("a:\tb\nc: [1,\t2]\n", null).data).toEqual({ a: "b", c: [1, 2] })
  })

  it("finds `$ref` members, written plainly or escaped", () => {
    expect(parseYaml("a: 1\n", null).index.hasRefs).toBe(false)
    expect(parseYaml("a: {$ref: '#/b'}\n", null).index.hasRefs).toBe(true)
    expect(parseYaml('a: {"\\x24ref": "#/b"}\n', null).index.hasRefs).toBe(true)
  })
})

describe("parseYaml: syntax errors and warnings", () => {
  it("reports the first syntax error with its range; the document then has no data", () => {
    const cases: [string, string, Range][] = [
      ["a: 1\n  b: 2\n", "Invalid YAML: mapping values are not allowed here", r(1, 3, 1, 3)],
      ["a: 'x\n", "Invalid YAML: a quoted scalar is not closed", r(0, 3, 0, 3)],
      ['a: "x\\q"\n', "Invalid YAML: an invalid escape in a double-quoted scalar", r(0, 5, 0, 7)],
      ["[1,\n", "Invalid YAML: a flow collection is not closed", r(1, 0, 1, 0)],
      ["- a\nb: 1\n", "Invalid YAML: the block sequence was expected to end here", r(1, 0, 1, 0)],
    ]
    for (const [text, message, range] of cases) {
      const doc = parseYaml(text, "/api.yaml")
      expect(doc.data).toBeNull()
      expect(doc.diagnostics).toEqual([{ code: "parser", message, path: [], severity: 0, source: "/api.yaml", range }])
    }
  })

  it("reports an undefined alias, a second document and an unknown tag at their nodes", () => {
    expect(messages("a: x\nb: *nope\n")).toEqual([
      ["Invalid YAML: an alias names an anchor that is not defined before it", 0, ["b"], r(1, 3, 1, 8)],
    ])
    expect(messages("a: 1\n---\nb: 2\n")).toEqual([["Invalid YAML: a second document", 0, [], r(2, 0, 2, 4)]])
    expect(messages("a:\n  - !custom x\n")).toEqual([
      ["A tag the schema does not know: the node's content is read as it is", 1, ["a", 0], r(1, 12, 1, 13)],
    ])
  })

  it("places a problem in a mapping with merged members at the member written there", () => {
    expect(messages("base: &b {x: 1}\nm:\n  <<: *b\n  y: *nope\n")[0]?.[2]).toEqual(["m", "y"])
  })

  it("orders problems by position and leaves the source out for a document without one", () => {
    const doc = parseYaml("b: !t 1\na: *x\n", null)
    expect(doc.diagnostics.map((result) => [result.range.start.line, result.severity])).toEqual([
      [0, 1],
      [1, 0],
    ])
    expect(doc.diagnostics[0]).not.toHaveProperty("source")
  })
})

describe("parseYaml: locations", () => {
  const text = "info:\n  title: Pets\n  tags: [a, {b: c}]\n\npaths:\n  - x\n  - y\n"

  it("spans a block collection from its first entry to the end of its last, a flow one bracket to bracket", () => {
    expect(rangeAt(text, [])).toEqual(r(0, 0, 6, 5))
    expect(rangeAt(text, ["info"])).toEqual(r(1, 2, 2, 19))
    expect(rangeAt(text, ["info", "tags"])).toEqual(r(2, 8, 2, 19))
    expect(rangeAt(text, ["info", "tags", 1])).toEqual(r(2, 12, 2, 18))
    expect(rangeAt(text, ["paths"])).toEqual(r(5, 2, 6, 5))
    expect(rangeAt(text, ["info", "title"])).toEqual(r(1, 9, 1, 13))
  })

  it("spans a block scalar from its indicator to its last character", () => {
    expect(rangeAt("a: |\n  one\n  two\n\nb: 1\n", ["a"])).toEqual(r(0, 3, 2, 5))
  })

  it("reads an index as a number or its decimal text, a key as its text", () => {
    expect(rangeAt(text, ["paths", "1"])).toEqual(r(6, 4, 6, 5))
    expect(rangeAt("200: x\n", [200])).toEqual(r(0, 5, 0, 6))
    expect(rangeAt(text, ["paths", "-1"])).toBeUndefined()
  })

  it("locates a missing member at its closest existing ancestor only when asked", () => {
    expect(rangeAt(text, ["info", "contact", "name"])).toBeUndefined()
    expect(rangeAt(text, ["info", "contact", "name"], true)).toEqual(r(1, 2, 2, 19))
    expect(rangeAt(text, ["nothing"], true)).toEqual(r(0, 0, 6, 5))
  })

  it("gives key ranges, none for the root and items", () => {
    expect(keyAt(text, ["info", "title"])).toEqual(r(1, 2, 1, 7))
    expect(keyAt("'a b': 1\n", ["a b"])).toEqual(r(0, 0, 0, 5))
    expect(keyAt(text, ["paths", 0])).toBeUndefined()
    expect(keyAt(text, [])).toBeUndefined()
    expect(keyAt(text, ["info", "contact"])).toBeUndefined()
    expect(keyAt(text, ["info", "contact"], true)).toEqual(r(0, 0, 0, 4))
  })

  it("locates a path through an alias in the anchored node", () => {
    const doc = parseYaml("a: &x\n  b: 1\nc: *x\n", null)
    expect(doc.locate(["c"], false)?.range).toEqual(r(2, 3, 2, 5))
    expect(doc.locate(["c", "b"], false)?.range).toEqual(r(1, 5, 1, 6))
  })

  it("ends lines at \\n, \\r\\n and a lone \\r alike", () => {
    for (const eol of ["\n", "\r\n", "\r"]) {
      const lines = ["a: 1", "b:", "  - 1", "  - 2", "", "c: 3"].join(eol) + eol
      expect(rangeAt(lines, ["b"])).toEqual(r(2, 2, 3, 5))
      expect(rangeAt(lines, ["c"])).toEqual(r(5, 3, 5, 4))
      expect(messages(`a: 1${eol}a: 2${eol}`)[0]?.[3]).toEqual(r(1, 0, 1, 1))
    }
  })
})

describe("parseYaml: JSON text", () => {
  it("reads JSON text as JSON: the same data, problems and ranges", () => {
    const text = '{\n  "a": [1, {"b": null}],\n  "a": 2,\n  "c": {"d": "e"}\n}\n'
    const yaml = parseYaml(text, "/api.yaml")
    const json = parseJson(text, "/api.yaml")
    expect(yaml.data).toEqual(json.data)
    expect(yaml.diagnostics).toEqual(json.diagnostics)
    for (const path of [[], ["a"], ["c", "d"], ["c", "x"]]) {
      expect(yaml.locate(path, true)).toEqual(json.locate(path, true))
      expect(yaml.locateKey(path, false)).toEqual(json.locateKey(path, false))
    }
  })

  it("reads YAML that only starts like JSON as YAML", () => {
    expect(parseYaml("[a, b]\n", null).data).toEqual(["a", "b"])
    expect(parseYaml("  {a: 1}", null).data).toEqual({ a: 1 })
  })
})
