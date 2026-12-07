// `stringify`: the block layout, the JSON data model (toJSON, left-out members, null items, numbers JSON cannot
// write), shared and self-containing values, explicit long keys, no depth limit, option checks.

import { describe, expect, it } from "vite-plus/test"
import { stringify, yamlKey, yamlScalar } from "../../src/emit/index.ts"
import { mismatch } from "./readers.ts"

const reads = (value: unknown, text: string): void => expect([text, mismatch(text, value)]).toEqual([text, undefined])

describe("layout", () => {
  it("maps, sequences indented under their key, compact items, empty collections, key order kept", () => {
    const value = { b: 1, a: [1, { x: 1, y: [] }, [2, [3, {}]], []], c: { d: { e: null } }, e: {}, "0": true }
    const text = stringify(value)
    expect(text).toBe(
      [
        '"0": true',
        "b: 1",
        "a:",
        "  - 1",
        "  - x: 1",
        '    "y": []',
        "  - - 2",
        "    - - 3",
        "      - {}",
        "  - []",
        "c:",
        "  d:",
        "    e: null",
        "e: {}",
        "",
      ].join("\n"),
    )
    reads(value, text)
    expect(stringify({ a: [1, { b: [2] }] }, { indent: 4 })).toBe("a:\n    - 1\n    - b:\n          - 2\n")
  })

  it("roots: scalars, empty and non-empty collections", () => {
    expect(stringify(null)).toBe("null\n")
    expect(stringify(true)).toBe("true\n")
    expect(stringify(false)).toBe("false\n")
    expect(stringify(1.5)).toBe("1.5\n")
    expect(stringify("a")).toBe("a\n")
    expect(stringify("yes")).toBe('"yes"\n')
    expect(stringify("a\nb")).toBe("|-\n  a\n  b\n")
    expect(stringify({})).toBe("{}\n")
    expect(stringify([])).toBe("[]\n")
    expect(stringify([1])).toBe("- 1\n")
  })
})

describe("data model", () => {
  it("numbers as every reader reads them back", () => {
    const numbers = [
      0,
      -0,
      1,
      -1,
      0.1,
      1e21,
      1e-7,
      2 ** 53 + 2,
      -(2 ** 63),
      5e-324,
      Number.MAX_VALUE,
      Infinity,
      -Infinity,
      NaN,
    ]
    const text = stringify(numbers)
    expect(text).toContain("- -0.0\n")
    expect(text).toContain("- .inf\n- -.inf\n- .nan\n")
    reads(numbers, text)
    expect([yamlScalar(-0), yamlScalar(Infinity), yamlScalar(-Infinity), yamlScalar(NaN), yamlScalar(1e21)]).toEqual([
      "-0.0",
      ".inf",
      "-.inf",
      ".nan",
      "1e+21",
    ])
    expect([yamlScalar(true), yamlScalar(false), yamlScalar(null)]).toEqual(["true", "false", "null"])
    expect([yamlScalar("a"), yamlScalar("a: b"), yamlScalar("a\nb")]).toEqual(["a", '"a: b"', "|-\n  a\n  b"])
  })

  it("JSON's model: toJSON, members left out, items written as null", () => {
    const value = {
      date: new Date(0),
      custom: { toJSON: (key: string) => `key ${key}` },
      gone: { toJSON: () => undefined },
      u: undefined,
      f: () => 1,
      s: Symbol("s"),
      list: [undefined, () => 1, Symbol("t"), { toJSON: (key: string) => key }],
      [Symbol("hidden")]: 1,
    }
    expect(stringify(value)).toBe(
      'date: "1970-01-01T00:00:00.000Z"\ncustom: key custom\nlist:\n  - null\n  - null\n  - null\n  - "3"\n',
    )
    expect(stringify({ toJSON: () => [1] })).toBe("- 1\n")
    expect(stringify({ toJSON: () => "x" })).toBe("x\n")
    expect(stringify({ toJSON: () => 2 })).toBe("2\n")
    const holes: number[] = []
    holes[0] = 1
    holes[2] = 3
    expect(stringify(holes)).toBe("- 1\n- null\n- 3\n")
  })

  it("a map whose members are all left out is {}", () => {
    expect(stringify({ a: undefined })).toBe("{}\n")
    expect(stringify({ a: { b: undefined } })).toBe("a: {}\n")
    expect(stringify([{ b: undefined }])).toBe("- {}\n")
    expect(stringify({ a: { b: undefined }, c: 1 })).toBe("a: {}\nc: 1\n")
  })

  it("own keys only: __proto__ as a key, inherited members left out", () => {
    const value = JSON.parse('{"__proto__": {"a": 1}, "b": 2}') as unknown
    const text = stringify(value)
    expect(text).toBe("__proto__:\n  a: 1\nb: 2\n")
    reads(value, text)
    expect(stringify(Object.create({ inherited: 1 }) as object)).toBe("{}\n")
  })

  it("an object met twice is written twice", () => {
    const shared = { s: [1] }
    expect(stringify({ a: shared, b: [shared, shared] })).toBe(
      "a:\n  s:\n    - 1\nb:\n  - s:\n      - 1\n  - s:\n      - 1\n",
    )
  })

  it("throws a TypeError for what YAML cannot hold", () => {
    expect(() => stringify(undefined)).toThrow(new TypeError("@api-spec/yaml: stringify cannot write undefined"))
    expect(() => stringify(() => 1)).toThrow(TypeError)
    expect(() => stringify(Symbol("s"))).toThrow(TypeError)
    expect(() => stringify({ toJSON: () => undefined })).toThrow(TypeError)
    expect(() => stringify(1n)).toThrow(new TypeError("@api-spec/yaml: stringify cannot write a BigInt"))
    expect(() => stringify({ a: [1n] })).toThrow(TypeError)
    expect(() => yamlScalar({} as unknown as string)).toThrow(
      new TypeError("@api-spec/yaml: yamlScalar takes a string, a number, a boolean or null, not object"),
    )
    expect(() => yamlKey(1 as unknown as string)).toThrow(
      new TypeError("@api-spec/yaml: yamlKey takes a string, not number"),
    )
  })

  it("throws a TypeError for a value that contains itself, with its JSON pointer", () => {
    const a: Record<string, unknown> = { x: 1 }
    a["self/~"] = { list: [a] }
    expect(() => stringify(a)).toThrow(
      new TypeError("@api-spec/yaml: stringify met a value that contains itself at /self~1~0/list/0"),
    )
    const list: unknown[] = []
    list.push(list)
    expect(() => stringify(list)).toThrow(
      new TypeError("@api-spec/yaml: stringify met a value that contains itself at /0"),
    )
    let deep: Record<string, unknown> = {}
    const root = deep
    for (let i = 0; i < 300; i++) deep = deep["k"] = {}
    deep["back"] = root
    expect(() => stringify(root)).toThrow(/contains itself at \/k\/k\/.*\/back$/)
    const late: Record<string, unknown> = {}
    let at: Record<string, unknown> = {}
    const top = at
    for (let i = 0; i < 300; i++) at = at["k"] = {}
    at["loop"] = late
    late["again"] = late
    expect(() => stringify(top)).toThrow(/contains itself at \/k(\/k)+\/loop\/again$/)
  })
})

describe("keys longer than an implicit key may be", () => {
  it("are written as explicit keys", () => {
    const long = "k".repeat(1001)
    const value = { [long]: { a: 1 }, ["s".repeat(999)]: [1], [`${"q".repeat(1000)}: `]: "v", short: 1 }
    const text = stringify(value)
    expect(text).toContain(`? ${long}\n: a: 1\n`)
    expect(text).toContain(`${"s".repeat(999)}:\n  - 1\n`)
    reads(value, text)
    reads({ [long]: [] }, stringify({ [long]: [] }))
    expect(stringify({ [long]: [] })).toBe(`? ${long}\n: []\n`)
    expect(yamlKey(long)).toBe(long)
  })
})

describe("no depth limit", () => {
  it("1,000,000 nested sequences in linear time", () => {
    let value: unknown = "x"
    for (let i = 0; i < 1_000_000; i++) value = [value]
    const text = stringify(value)
    expect(text.length).toBe(2_000_002)
    expect(text.endsWith("- - x\n")).toBe(true)
  })

  it("maps nested beyond the cached indentation", () => {
    let value: unknown = "a\nb"
    for (let i = 0; i < 1_100; i++) value = { k: value }
    const text = stringify(value)
    expect(text.endsWith(`${" ".repeat(2_198)}k: |-\n${" ".repeat(2_200)}a\n${" ".repeat(2_200)}b\n`)).toBe(true)
  })
})

describe("options", () => {
  it("are checked", () => {
    const invalid: [object, string][] = [
      [{ string: "folded" }, "string: folded"],
      [{ quote: "plain" }, "quote: plain"],
      [{ multiline: "x" }, "multiline: x"],
      [{ key: 1 }, "key: 1"],
      [{ indent: 0 }, "indent: 0"],
      [{ indent: 10 }, "indent: 10"],
      [{ indent: 1.5 }, "indent: 1.5"],
      [{ indent: "2" }, "indent: 2"],
      [{ lineWidth: Number.NaN }, "lineWidth: NaN"],
      [{ lineWidth: "80" }, "lineWidth: 80"],
      [{ string: "toString" }, "string: toString"],
    ]
    for (const [options, message] of invalid) {
      expect(() => stringify("a\nb", options)).toThrow(new TypeError(`@api-spec/yaml: invalid option ${message}`))
      expect(() => yamlScalar("a: b", options)).toThrow(TypeError)
      expect(() => yamlKey("a", options)).toThrow(TypeError)
    }
  })

  it("are read on every call of yamlScalar and yamlKey", () => {
    const options: { quote?: "single" | "double"; key?: "plain" | "single" } = { quote: "double" }
    expect(yamlScalar("a: b", options)).toBe('"a: b"')
    options.quote = "single"
    expect(yamlScalar("a: b", options)).toBe("'a: b'")
    expect(yamlScalar("a\nb", options)).toBe("|-\n  a\n  b")
    expect(yamlKey("a", options)).toBe("a")
    options.key = "single"
    expect(yamlKey("a", options)).toBe("'a'")
    expect(yamlKey("a\nb", options)).toBe('"a\\nb"')
  })
})
