// `parse`: data of the YAML 1.2 core schema and of YAML 1.1, documents, aliases (shared identity, cycles), merge
// keys, duplicate keys, tags, keys, and the errors it throws.

import { describe, expect, it } from "vite-plus/test"
import { parse, type ParseOptions } from "../../src/parse/index.ts"
import { YamlSyntaxError } from "../../src/scanner/input/syntax-error.ts"

const value = (text: string, options?: ParseOptions): unknown => (parse(`k: ${text}`, options) as { k: unknown }).k

const error = (text: string, options?: ParseOptions & { all?: boolean }): YamlSyntaxError => {
  try {
    parse(text, options)
  } catch (thrown) {
    if (thrown instanceof YamlSyntaxError) return thrown
    throw thrown
  }
  throw new Error(`no error for ${JSON.stringify(text)}`)
}

describe("core schema", () => {
  it.each([
    ["null", null],
    ["Null", null],
    ["NULL", null],
    ["~", null],
    ["", null],
    ["true", true],
    ["True", true],
    ["FALSE", false],
    ["nul", "nul"],
    ["yes", "yes"],
    ["on", "on"],
    ["0", 0],
    ["012", 12],
    ["-12", -12],
    ["+12", 12],
    ["1234567890123456", 1234567890123456],
    ["123456789012345678901", Number("123456789012345678901")],
    ["1.5", 1.5],
    ["1.", 1],
    [".5", 0.5],
    ["-1.5e3", -1500],
    ["1E+2", 100],
    ["0o17", 15],
    ["0x1F", 31],
    ["0x1f", 31],
    [".inf", Infinity],
    ["-.Inf", -Infinity],
    ["+.INF", Infinity],
    [".nan", Number.NaN],
    [".NaN", Number.NaN],
    ["0b101", "0b101"],
    ["1_000", "1_000"],
    ["1:30", "1:30"],
    ["1.0.0", "1.0.0"],
    ["2001-12-14", "2001-12-14"],
    ["-x", "-x"],
    [".", "."],
    ["+.", "+."],
    ["0x", "0x"],
    ["ünïcode", "ünïcode"],
    ["'1'", "1"],
    ['"true"', "true"],
    ["|\n  null\n", "null\n"],
  ])("%j", (text, expected) => {
    expect(value(text)).toEqual(expected)
  })

  it("reads the integer -0 as 0 and keeps the sign of the float -0.0", () => {
    expect(Object.is(value("-0"), 0)).toBe(true)
    expect(Object.is(value("-0.0"), -0)).toBe(true)
    expect(Object.is(value("-0e1"), -0)).toBe(true)
  })
})

describe("YAML 1.1 schema", () => {
  const v11 = { schema: "yaml-1.1" } as const
  it.each([
    ["y", true],
    ["Yes", true],
    ["ON", true],
    ["n", false],
    ["no", false],
    ["Off", false],
    ["~", null],
    ["", null],
    ["null", null],
    ["true", true],
    ["maybe", "maybe"],
    ["Yesterday", "Yesterday"],
    ["0", 0],
    ["12", 12],
    ["010", 8],
    ["-010", -8],
    ["08", 8],
    ["0b1_01", 5],
    ["-0b101", -5],
    ["0x1_F", 31],
    ["+0x1F", 31],
    ["1_000", 1000],
    ["-1_000", -1000],
    ["1.5", 1.5],
    ["1_0.5", 10.5],
    ["1.", 1],
    [".5", 0.5],
    ["1e3", 1000],
    ["1.5E-1", 0.15],
    ["1:30", 90],
    ["-1:30", -90],
    ["190:20:30", 685230],
    ["1:30.5", 90.5],
    [".inf", Infinity],
    ["-.inf", -Infinity],
    [".NaN", Number.NaN],
    [".", "."],
    ["+.", "+."],
    ["1:60", "1:60"],
    ["1.0.0", "1.0.0"],
    ["2001-12-14", "2001-12-14"],
    ["0x", "0x"],
    ["12345678901234567", Number("12345678901234567")],
  ])("%j", (text, expected) => {
    expect(value(text, v11)).toEqual(expected)
  })

  it("is chosen by %YAML 1.1 (and 1.0) unless a schema is given", () => {
    expect(parse("%YAML 1.1\n---\nk: yes")).toEqual({ k: true })
    expect(parse("%YAML 1.0\n---\nk: yes")).toEqual({ k: true })
    expect(parse("%YAML 1.2\n---\nk: yes")).toEqual({ k: "yes" })
    expect(parse("%YAML 1.1\n---\nk: yes", { schema: "core" })).toEqual({ k: "yes" })
    expect(parse("k: yes", { schema: "yaml-1.1" })).toEqual({ k: true })
  })
})

describe("tags", () => {
  it.each([
    ["!!str 12", "12"],
    ["! 12", "12"],
    ["!!str", ""],
    ["!!int '12'", 12],
    ["!!float 1", 1],
    ["!!float '1.5'", 1.5],
    ['!!bool "true"', true],
    ["!!null ''", null],
    ["!!binary aGVsbG8=", "aGVsbG8="],
    ["!local 12", "12"],
    ["!local '12'", "12"],
    ["!<tag:example.com,2000:x> true", "true"],
  ])("%j", (text, expected) => {
    expect(value(text)).toEqual(expected)
  })

  it("tags on collections are read as untagged", () => {
    expect(parse("!!set\n? a\n? b")).toEqual({ a: null, b: null })
    expect(parse("!!omap\n- a: 1\n- b: 2")).toEqual([{ a: 1 }, { b: 2 }])
  })

  it.each([
    ["!!int 1.5", "'1.5' is not a valid int"],
    ["!!int x", "'x' is not a valid int"],
    ["!!float x", "'x' is not a valid float"],
    ["!!bool 1", "'1' is not a valid bool"],
    ["!!null x", "'x' is not a valid null"],
  ])("%j is an error", (text, message) => {
    const thrown = error(`k: ${text}`)
    expect(thrown.code).toBe("invalid-tagged-value")
    expect(thrown.message).toBe(`${message} at line 1, column 4`)
  })
})

describe("keys", () => {
  it("are strings of the typed scalar", () => {
    expect(parse("200: a\n1.0: b\n0x10: c\ntrue: d\n~: e\n.inf: f\nabc: g\n'1.0': h\n012: i\n0: j")).toEqual({
      200: "a",
      1: "b",
      16: "c",
      true: "d",
      "": "e",
      Infinity: "f",
      abc: "g",
      "1.0": "h",
      12: "i",
      0: "j",
    })
  })

  it("of YAML 1.1", () => {
    expect(parse("on: a\nyes: b\n0x1F: c", { schema: "yaml-1.1", duplicateKeys: "last" })).toEqual({
      true: "b",
      31: "c",
    })
    expect(parse("é: a", { schema: "yaml-1.1" })).toEqual({ é: "a" })
    expect(parse("? \n: a\nyaml: b\n12: c\n012: d", { schema: "yaml-1.1" })).toEqual({
      "": "a",
      yaml: "b",
      12: "c",
      10: "d",
    })
  })

  it("with properties", () => {
    expect(parse("!!str 1.0: a\n&k 2: b\nc: *k")).toEqual({ "1.0": "a", 2: "b", c: 2 })
    expect(parse("&k x: 1\n*k : 2", { duplicateKeys: "last" })).toEqual({ x: 2 })
  })

  it("empty keys", () => {
    expect(parse("? \n: a")).toEqual({ "": "a" })
    expect(parse("{: a}")).toEqual({ "": "a" })
  })

  it("__proto__ is an own property, never the prototype", () => {
    const data = parse("__proto__: {polluted: true}\na: 1") as Record<string, unknown>
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
    expect(Object.keys(data)).toEqual(["__proto__", "a"])
    expect(Object.getOwnPropertyDescriptor(data, "__proto__")).toEqual({
      value: { polluted: true },
      writable: true,
      enumerable: true,
      configurable: true,
    })
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined()
  })

  it("a collection cannot be a key", () => {
    expect(error("? [a]\n: b").code).toBe("complex-key")
    expect(error("{a: 1}: b").code).toBe("complex-key")
    const thrown = error("- &a [x]\n- {*a : b}")
    expect(thrown.code).toBe("complex-key")
    expect(thrown.message).toBe(
      "a collection as a mapping key needs `maps: true` (a JS object has string keys) at line 2, column 4",
    )
  })
})

describe("duplicate keys", () => {
  it("are an error by default", () => {
    const thrown = error("a: 1\nb: 2\na: 3")
    expect(thrown.code).toBe("duplicate-key")
    expect(thrown.message).toBe("the key 'a' is defined twice at line 3, column 1")
    expect(thrown.span).toEqual({ start: 10, end: 11, line: 3, column: 1, endLine: 3, endColumn: 2 })
    expect(error("1: a\n1.0: b").code).toBe("duplicate-key")
    expect(error("{a: 1, a: 2}", { duplicateKeys: "error" }).code).toBe("duplicate-key")
  })

  it("keep the first or the last value", () => {
    expect(parse("a: 1\nb: 2\na: 3", { duplicateKeys: "first" })).toEqual({ a: 1, b: 2 })
    expect(parse("a: 1\nb: 2\na: 3", { duplicateKeys: "last" })).toEqual({ a: 3, b: 2 })
    expect(parse("a: 1\na: [x]\nb: 2", { duplicateKeys: "first" })).toEqual({ a: 1, b: 2 })
  })

  it("prototype names are ordinary keys", () => {
    expect(parse("constructor: 1\ntoString: 2\nhasOwnProperty: 3")).toEqual({
      constructor: 1,
      toString: 2,
      hasOwnProperty: 3,
    })
  })
})

describe("anchors and aliases", () => {
  it("an alias is the anchored value itself", () => {
    const data = parse("a: &x {b: [1]}\nc: *x\nd: &s str\ne: *s") as Record<string, unknown>
    expect(data["c"]).toBe(data["a"])
    expect(data["e"]).toBe("str")
  })

  it("a recursive alias is a cycle", () => {
    const list = parse("&a [1, *a]") as unknown[]
    expect(list[1]).toBe(list)
    const map = parse("&m\nself: *m") as Record<string, unknown>
    expect(map["self"]).toBe(map)
  })

  it("a later anchor of the same name replaces the earlier one", () => {
    expect(parse("- &a 1\n- *a\n- &a 2\n- *a")).toEqual([1, 1, 2, 2])
  })

  it("many aliases cost nothing (no expansion, no limit)", () => {
    const levels = Array.from({ length: 40 }, (_, i) => `l${i + 1}: &l${i + 1} [*l${i}, *l${i}]`).join("\n")
    const data = parse(`l0: &l0 [x]\n${levels}`) as Record<string, unknown[]>
    expect(data["l40"]?.[0]).toBe(data["l39"])
  })

  it("an undefined alias is an error", () => {
    const thrown = error("a: *x")
    expect(thrown.code).toBe("undefined-alias")
    expect(thrown.message).toBe("the anchor 'x' is not defined at line 1, column 4")
    expect(error("a: &y 1\nb: *x").code).toBe("undefined-alias")
  })

  it("anchors belong to their document", () => {
    expect(error("&a x\n---\n*a", { all: true }).code).toBe("undefined-alias")
  })
})

describe("merge keys", () => {
  const merge = { merge: true } as const

  it("are off for the core schema: `<<` is a key", () => {
    expect(parse("a: &a {x: 1}\nb:\n  <<: *a")).toEqual({ a: { x: 1 }, b: { "<<": { x: 1 } } })
  })

  it("merge a mapping in, explicit keys first", () => {
    const data = parse("a: &a {x: 1, y: 2}\nb:\n  y: 3\n  <<: *a\n  z: 4", merge)
    expect(data).toEqual({ a: { x: 1, y: 2 }, b: { y: 3, x: 1, z: 4 } })
    expect(Object.keys((data as Record<string, object>)["b"] as object)).toEqual(["y", "x", "z"])
  })

  it("a later key replaces a merged member in place, without a duplicate error", () => {
    const data = parse("a: &a {x: 1, y: 2}\nb:\n  <<: *a\n  x: 5", merge) as Record<string, object>
    expect(data["b"]).toEqual({ x: 5, y: 2 })
    expect(error("a: &a {x: 1}\nb:\n  <<: *a\n  x: 5\n  x: 6", merge).code).toBe("duplicate-key")
  })

  it("a sequence of mappings: the first source wins", () => {
    const text = "- &a {x: 1, y: 1}\n- &b {y: 2, z: 2}\n- <<: [*a, *b]\n  w: 0"
    expect((parse(text, merge) as unknown[])[2]).toEqual({ x: 1, y: 1, z: 2, w: 0 })
  })

  it("inline values, several merge keys, __proto__", () => {
    expect(parse("<<: {a: 1}\n<<: [{a: 2, b: 2}]\nc: 3", merge)).toEqual({ a: 1, b: 2, c: 3 })
    const data = parse("<<: {__proto__: 1}", merge) as Record<string, unknown>
    expect(Object.keys(data)).toEqual(["__proto__"])
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
  })

  it("only a plain `<<` merges", () => {
    expect(parse("'<<': {a: 1}", merge)).toEqual({ "<<": { a: 1 } })
    expect(parse("!!str <<: {a: 1}", merge)).toEqual({ "<<": { a: 1 } })
  })

  it("are on for YAML 1.1 unless turned off", () => {
    expect(parse("<<: {a: 1}", { schema: "yaml-1.1" })).toEqual({ a: 1 })
    expect(parse("<<: {a: 1}", { schema: "yaml-1.1", merge: false })).toEqual({ "<<": { a: 1 } })
  })

  it("of a value that is not a mapping is an error", () => {
    const thrown = error("x: 1\n<<: 2", merge)
    expect(thrown.code).toBe("invalid-merge")
    expect(thrown.message).toBe("a merge key's value must be a mapping or a sequence of mappings at line 2, column 1")
    expect(error("<<: [{a: 1}, 2]", merge).code).toBe("invalid-merge")
    expect(error("a: &a [1]\n<<: *a", merge).code).toBe("invalid-merge")
    expect(error("<<: [[1]]", merge).code).toBe("invalid-merge")
  })
})

describe("documents", () => {
  it("one document; an empty stream is null", () => {
    expect(parse("")).toBeNull()
    expect(parse("# only a comment\n")).toBeNull()
    expect(parse("---\n")).toBeNull()
    expect(parse("--- a\n...\n")).toBe("a")
    expect(parse("[1, 2]")).toEqual([1, 2])
  })

  it("a second document is an error without `all`", () => {
    const thrown = error("a\n---\nb")
    expect(thrown.code).toBe("extra-document")
    expect(thrown.message).toBe("a second document (read every document with `all: true`) at line 2, column 1")
    expect(error("a\n---\nb", { all: false }).code).toBe("extra-document")
  })

  it("every document with `all`", () => {
    expect(parse("", { all: true })).toEqual([])
    expect(parse("a\n---\nb\n--- !!int 3\n---\n", { all: true })).toEqual(["a", "b", 3, null])
    expect(parse("%YAML 1.1\n--- yes\n...\n--- yes", { all: true })).toEqual([true, "yes"])
  })
})

describe("errors", () => {
  it("syntax errors are YamlSyntaxErrors with a code, a span and the position in the message", () => {
    const thrown = error("a: [1, 2\nb: 3")
    expect(thrown).toBeInstanceOf(SyntaxError)
    expect(thrown.name).toBe("YamlSyntaxError")
    expect(thrown.message).toMatch(/ at line \d+, column \d+$/)
    expect(thrown.span.line).toBeGreaterThan(0)
  })
})

describe("data", () => {
  it("plain objects and arrays in source order", () => {
    const data = parse("b: 1\na:\n  - x\n  - {c: d}\nz: [1, [2, []], {}]")
    expect(data).toEqual({ b: 1, a: ["x", { c: "d" }], z: [1, [2, []], {}] })
    expect(Object.keys(data as object)).toEqual(["b", "a", "z"])
    expect(Object.getPrototypeOf(data)).toBe(Object.prototype)
  })

  it("scalar styles", () => {
    expect(parse("a: 'it''s'\nb: \"x\\ty\"\nc: |\n  l1\n  l2\nd: >-\n  f1\n  f2\ne: p1\n  p2")).toEqual({
      a: "it's",
      b: "x\ty",
      c: "l1\nl2\n",
      d: "f1 f2",
      e: "p1 p2",
    })
  })
})
