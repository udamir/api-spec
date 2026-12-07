// The JSON and YAML adapters on small inputs, each compared with Spectral 6.17.1's parsers (data with key order,
// parser diagnostics, ranges of every path and of missing children, with `closest` false and true).

import { describe, expect, it } from "vite-plus/test"
import { compareWithSpectral, spectralDocument } from "./oracle.ts"
import type { ParserName } from "./oracle.ts"
import { parseJson } from "../../src/parse/json.ts"
import { parseYaml } from "../../src/parse/yaml.ts"

const check = (text: string, parser: ParserName, source = "/api/doc.yaml"): void => {
  const ours = parser === "yaml" ? parseYaml(text, source) : parseJson(text, source)
  const result = compareWithSpectral(ours, spectralDocument(text, parser, source), parser)
  expect({
    data: result.data,
    keyOrder: result.keyOrder,
    diagnostics: result.diagnostics,
    ranges: result.rangeMismatches,
  }).toEqual({
    data: true,
    keyOrder: true,
    diagnostics: true,
    ranges: [],
  })
}

const JSON_CASES = [
  "{}\n",
  "[ ]\n\n",
  "{}\r\n",
  '{"a" : {"b":1}, "c":[1,2], "a":{}}',
  '\n{"a": 1, "200": {"x": [true, null, "s\\u0041"]}, "1": 2, "b\\"q": []}',
  '{"a": [], "b": {}, "c": [{}], "d": {"e": []}, "f": [[1, [2]], {"g": {"h": "i"}}]}',
  "[-12345678901234567890123, 12345678901234567890123, -0, 1e999, 0.1e-400, -9007199254740993, 9007199254740993, 1.5E+3]",
  '{"a":1}\r\n',
  '{"a":\r1,\r"b": [2]}',
  '"just a string"',
  "  [1]",
  '{"$ref": "#/x", "a": {"$ref": 1}, "a": {"b": {"b": 1, "b": 2}}}',
  '{"k\\u0041": 1, "kA": 2, "x": "\\u2028\\u0000\\/"}',
  '{"a": "x\u2028y\u0085z\u007f"}',
]

const INVALID_JSON = [
  '{"a":1,}',
  '// c\n{"a":1, "a": [1,{}], "b": nul}',
  '\ufeff{"a":1}',
  "",
  "   ",
  '{"a": 1 "b": 2}',
  '{"a": [1 2, ], "b": "x\ny"}',
  '{"a": 01, "b": -, "c": 1.e5, "d": "\\q\\u12", "e": /* x */ true, "f": tru, "g": 1e, "h": 1e+}',
  "[1, 2",
  '{"a": {"b": 1',
  '{"a" 1, "b": {"c":2}}',
  '{"a":\u20281,\u2029"b": [2]}',
  '{"a": "unterminated',
  '{"a": "bad \u0001 char", "b": "\\',
  "/* unterminated comment",
  "{/ }",
  "[1] [2]",
  '{"a": 1, "a": 2, "b": [{"c": 1, "c": [3]}]}',
  "[,1]",
  '{,"a":1}',
  '{"a":}',
  '{"a" "b"}',
  "{1: 2}",
  '["\\u00e9", -, -1, 2.5.6]',
  '{"a": [1, {"b": 2}] , "c": [true, false, null]}',
  '\t{"tabs":\t1}',
  '{"a":\r\n1, "b": [1 2]}',
  '/* multi\r\nline\ncomment */ {"a": 2e+5, "b": null, "c": [null], "d": 2E5}, 1',
  '[{"c": 1, "c": [3]}, {"d": 1, "d": 2}',
  '{"a": {"b": nul}, "c": 1}',
  '{"x": {"b": nul}, "y": {"z": 1, "z": 2}}',
  '[{"a": nul}, 1]',
  ":",
  "}",
  '{"a": "x\\ny\\t\\"\\\\\\/\\b\\f\\r"',
]

/** Inputs on which yaml-ast-parser (and so Spectral's Yaml parser) never returns. */
const JSON_ONLY = ['["\\u00C9\\u00c9", "\\uZZZZ", "\\']

const YAML_CASES = [
  "",
  "# only",
  "a: 1\n---\nb: 2",
  "a: 1\nb: [1, 2\nc: 3\n",
  "a:\n  - 1\n  - b: 2\n    c:\n  -\nd: &x {e: 1}\nf: *x\ng:\n  <<: *x\n  h: 2\n",
  "x: &a\n  b: *a\n  c: [*a, 1]\n  d: {e: *a}\ny:\n  <<: *a\n  z: 1\nw:\n  <<: [*a, {q: 1}]\n",
  '~: 1\nnull: 2\n1: a\n1.5: b\ntrue: c\n0x10: d\n12345678901234567890: e\n? [a]\n: f\n? {a: 1}\n: g\n"": h\n.inf: i\n.nan: j\n0o17: k\n',
  "a: 1\na: 2\nb: {c: 1, c: 2}\nd:\n  - {e: 1, e: 2}\n",
  "base: &b {x: 1, y: 2}\nm:\n  y: 0\n  <<: [*b, {z: 3, x: 9}]\n  w: 1\n  y: 5\n",
  "a: 0o17\nb: 0x1F\nc: +12\nd: 1e3\ne: .Inf\nf: -.inf\ng: 2020-01-01\nh: TRUE\ni: yes\nj: 1_000\nk: 012\nl: .NaN\nm: -.5\nn: 1.\n",
  "a: [1, 2,\n  3\nb: 1\n",
  "\ta: 1\n",
  "a:\n  b: 1\n   c: 2\n",
  "list:\n- a\n- b\n-\n- c: 1\n  d: [x, y]\n",
  "a: !!str 1\nb: !custom x\nc: |\n  line\n  line2\nd: >-\n  folded\n  text\ne: 'single'\nf: \"dbl\\n\"\n",
  "a: *undefined\nb: &x 1\nc: *x\n",
  "key with spaces: 1\n'quoted': 2\n\"a/b~c\": 3\n2: two\n10: ten\n",
  "m:\n  <<: abc\n  <<: [str, 5, [x, y]]\n  k: v\n",
  "s: &s [1, *s]\nt: *s\nu:\n  - *s\n",
  "anchor: &n\n  inner: &i {v: 1}\n  again: *i\nuse:\n  <<: *n\n  extra: *i\n",
  "self: &m\n  k: 1\n  loop:\n    <<: *m\n",
  "r: &r\n  a: [*r]\n  b: *r\nq:\n  <<: *r\n",
  "deep: &d\n  - x: *d\n  - [*d]\nref:\n  <<: [{y: 1}, {y: 2, z: [*d]}]\n",
  "a: {b: [c, {d: e}], f: g}\n",
  "a:\n  b:\n    c:\n",
  "---\na: 1\n",
  "\n\n  x: 1\n",
  "[a, b\n",
  "a: [b, c d\n",
  "a: {b: 1, c\n",
  "$ref: '#/a'\na: {$ref: '#/b'}\n",
  "a: 'unterminated\n",
  "a: \"\\x41\\u0041\"\nb: 'it''s'\n",
  "? a\n? b\n",
  "a:\r\n  b: 1\r\n",
  "a: 1\rb: 2\r",
  "first: 1\nsecond: [1, 2, 3]\nthird:\n  - a\n  -\n",
  "a: 12345678901234567890\nb: -12345678901234567890\n",
  "!custom x\n",
  "a: 1\rb: !foo x\r",
  "s: &s 1\nq: &q {inner: &i {r: *s}}\nuse: *q\n",
  "a: !include x.yaml\n",
  "m:\n  <<:\n  a: 1\n",
  "r: &r\n  x: 1\n  m:\n    <<: *r\n    k: [*r, 2]\n  n: *r\nw:\n  <<: *r\n",
]

describe("JSON as Spectral's Json parser reads it", () => {
  it.each(JSON_CASES)("valid JSON %j", (text) => check(text, "json", "/api/doc.json"))
  it.each(INVALID_JSON)("invalid JSON %j", (text) => check(text, "json", "/api/doc.json"))
  it.each(JSON_ONLY)("invalid JSON %j", (text) => check(text, "json", "/api/doc.json"))
})

describe("JSON as Spectral's Yaml parser reads it (the fast path)", () => {
  it.each(JSON_CASES)("%j", (text) => check(text, "yaml"))
  it.each(INVALID_JSON)("invalid JSON through the YAML parser %j", (text) => check(text, "yaml"))
  it.each(['{"<<": {"x": 1}, "y": 2}', '{\n\t"a":\t1}', '{"a": {"<<": [1]}}'])(
    "falls back to the YAML parser for %j",
    (text) => check(text, "yaml"),
  )
})

describe("YAML as Spectral's Yaml parser reads it", () => {
  it.each(YAML_CASES)("%j", (text) => check(text, "yaml"))
})

describe("document facts", () => {
  it("reports $ref members, the expanded node count and the parser", () => {
    expect(parseYaml("a: {$ref: x}", null).index.hasRefs).toBe(true)
    expect(parseYaml("a: {ref: x}", null).index.hasRefs).toBe(false)
    expect(parseYaml('{"a": {"$ref": "x"}}', null).index.hasRefs).toBe(true)
    expect(parseJson('{"a": {"$ref": "x"}', null).index.hasRefs).toBe(true)
    const yaml = parseYaml("a: &a [1, 2]\nb: [*a, *a]\n", null)
    expect(yaml.nodeCount).toBe(11)
    expect(yaml.parser).toBe("yaml")
    expect(parseJson("[1, [2]]", null).nodeCount).toBe(4)
    expect(parseJson("[1, [2]", null).nodeCount).toBe(4)
  })

  it("keeps parser results without a source when the document has none", () => {
    const [result] = parseYaml("a: 1\na: 2\n", null).diagnostics
    expect(result).toEqual({
      code: "parser",
      message: "Duplicate key: a",
      path: ["a"],
      severity: 0,
      range: { start: { line: 1, character: 0 }, end: { line: 1, character: 1 } },
    })
  })

  it("shares an alias value instead of copying it, so an alias bomb stays small (review R-11)", () => {
    const levels = ["a: &a [x, x, x, x, x, x, x, x, x, x]"]
    for (let i = 1; i < 12; i++)
      levels.push(`l${i}: &l${i} [${Array.from({ length: 10 }, () => (i === 1 ? "*a" : `*l${i - 1}`)).join(", ")}]`)
    const doc = parseYaml(levels.join("\n"), null)
    expect(doc.nodeCount).toBeGreaterThan(10 ** 12)
    const data = doc.data as Record<string, unknown[]>
    expect(data["l2"]?.[0]).toBe(data["l2"]?.[1])
  })

  it("reads key order for paths that do not exist or are not objects as undefined", () => {
    for (const doc of [parseYaml("a: [1]\n", null), parseJson('{"a": [1]}', null), parseJson('{"a": [1]', null)]) {
      expect(doc.keyOrder?.(["a"])).toBeUndefined()
      expect(doc.keyOrder?.(["missing"])).toBeUndefined()
      expect(doc.keyOrder?.([])).toEqual(["a"])
    }
    expect(parseJson('{"1": 1, "0": 0}', null).keyOrder?.([])).toEqual(["1", "0"])
    expect(parseJson('{"a": {"1": 1, "0": 0}}', null).keyOrder?.([`a`])).toEqual(["1", "0"])
    expect(parseJson('[{"b": 1, "a": 2}]', null).keyOrder?.([0])).toEqual(["b", "a"])
  })

  it("keeps a __proto__ member as data (Spectral's ordered objects set the prototype instead)", () => {
    for (const doc of [parseJson('{"__proto__": {"p": 1}}', null), parseYaml("__proto__: {p: 1}", null)]) {
      expect(Object.getOwnPropertyNames(doc.data)).toEqual(["__proto__"])
      expect(Object.getPrototypeOf(doc.data)).toBe(Object.prototype)
    }
  })

  it("locates through the JSON lookup rules of each parser", () => {
    const json = parseJson('{"0": {"x": 1}, "a": [10, 20]}', "/d.json")
    expect(json.locate([""], false)?.range.start).toEqual({ line: 0, character: 6 })
    expect(json.locate(["a", "1"], false)?.range.start).toEqual({ line: 0, character: 26 })
    expect(json.locate(["a", -1], true)?.range.start).toEqual({ line: 0, character: 21 })
    expect(json.locate(["a", 5], false)).toBeUndefined()
    const yaml = parseYaml('{"0": {"x": 1}, "a": [10, 20]}', "/d.json")
    expect(yaml.locate([0], false)).toBeUndefined()
    expect(yaml.locate(["a", "1"], false)?.range.start).toEqual({ line: 0, character: 26 })
    expect(yaml.locate(["a", 1.5], true)?.range.start).toEqual({ line: 0, character: 20 })
    expect(yaml.locate(["0", "x", "y"], true)?.range.start).toEqual({ line: 0, character: 12 })
  })
})

describe("duplicate keys in large objects", () => {
  const members = Array.from({ length: 20 }, (_, i) => `"k${i}": ${i}`)
  it.each([`{${members.join(", ")}, "k3": 0, "k19": 1}`, `{"x": {${members.join(", ")}}, "y": {"k1": 1, "k1": 2}}`])(
    "%#",
    (text) => {
      check(text, "yaml", "/api/doc.json")
      check(text, "json", "/api/doc.json")
    },
  )
})

describe("edge cases Spectral cannot be asked about", () => {
  it("reports a hex escape at the end of the text where Spectral's YAML parser hangs", () => {
    const doc = parseYaml('a: "x\\uZ"', null)
    expect(doc.diagnostics.map((result) => result.message)).toContain("Expected hexadecimal character")
    expect(parseYaml('a: "\\u0041"', null).data).toEqual({ a: "A" })
    expect(parseYaml(JSON_ONLY[0] ?? "", null).diagnostics.length).toBeGreaterThan(0)
  })

  it("locates nothing in an empty JSON document", () => {
    expect(parseJson("", null).locate(["a"], true)).toBeUndefined()
    expect(parseJson("", null).locate([], true)).toBeUndefined()
  })
})
