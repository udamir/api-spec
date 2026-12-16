// Every scalar style written where it can write the value, with the exact text, the chomping and indentation
// indicators the value needs and the documented fallbacks; each text read back unchanged by yaml (1.2, 1.1) and
// js-yaml as a member value, as a sequence item, nested, and at the root.

import { describe, expect, it } from "vite-plus/test"
import { stringify, yamlKey, yamlScalar, type ScalarOptions } from "../../src/emit/index.ts"
import { parse } from "../../src/parse/index.ts"
import { mismatch } from "./readers.ts"

const HIGH = String.fromCharCode(0xd800)
const LOW = String.fromCharCode(0xdc00)

/** `yamlScalar(value, options)` is `text`, and the text reads back in every position. */
const writes = (value: string, options: ScalarOptions, text: string): void => {
  expect([value, yamlScalar(value, options)]).toEqual([value, text])
  const docs: [string, unknown][] = [
    [stringify({ k: value }, options), { k: value }],
    [stringify([value], options), [value]],
    [stringify({ a: { b: [value] } }, options), { a: { b: [value] } }],
    [stringify(value, options), value],
  ]
  for (const [doc, data] of docs) expect([doc, mismatch(doc, data)]).toEqual([doc, undefined])
}

describe("one-line strings", () => {
  it("plain where every reader reads the same string", () => {
    const plain = [
      "a",
      "word with spaces",
      "/pets/{id}",
      "application/json",
      "a:b",
      "a#b",
      "-x",
      "?x",
      ":x",
      "::1/128",
      "e",
      "Yess",
    ]
    plain.push("日本 😀", "a\tb", "<", "=", "~x", "1.2.3", "v1", "2026-12-06x", ".x", "a'b", 'a"b', "é")
    for (const s of plain) writes(s, {}, s)
  })

  it("quoted where a reader types it or an indicator, blank, `: ` or ` #` keeps it from being plain", () => {
    const quoted = [
      "",
      "yes",
      "No",
      "y",
      "N",
      "on",
      "OFF",
      "true",
      "False",
      "null",
      "Null",
      "NULL",
      "~",
      "<<",
      "1",
      "-1",
      "+1",
      "1.0",
      ".5",
      "1.",
      "1e3",
      "e5",
      "+e5",
      ".",
      "+",
      "1_000",
      "0b101",
      "0o17",
      "017",
      "0x1F",
      "0x_",
      "12:30",
      "1:2:3",
      "190:20:30.15",
      ".inf",
      "-.Inf",
      ".nan",
      "2026-12-06",
      "2001-12-14 21:59:43.10 -5",
      "2001-12-14t21:59:43.10-05:00",
      "-",
      "- x",
      "-	x",
      "?",
      "? x",
      ":",
      ": x",
      ":\tx",
      "a:",
      "a: b",
      "a #b",
      "a	#b",
      "#x",
      "&a",
      "*a",
      "!a",
      "%a",
      "@a",
      "`a",
      "|",
      ">",
      "'a",
      '"a',
      ",a",
      "[a",
      "]a",
      "{a",
      "}a",
      " a",
      "a ",
      "	a",
      "a	",
      "---",
      "--- a",
      "---a",
      "...",
      "... a",
      "é: x",
      "a :",
    ]
    for (const s of quoted) {
      writes(s, {}, JSON.stringify(s))
      const double = s.includes("'") && !s.includes('"')
      writes(s, { quote: "single" }, double ? JSON.stringify(s) : `'${s.replaceAll("'", "''")}'`)
    }
  })

  it("escapes what plain and single-quoted scalars cannot carry, whatever the style", () => {
    const cases: [string, string][] = [
      ["a\u0000b", '"a\\u0000b"'],
      ["a\u0007", '"a\\u0007"'],
      ["\r", '"\\r"'],
      ["a\u007fb", '"a\\u007fb"'],
      ["a\u0085b", '"a\\u0085b"'],
      ["a\u009fb", '"a\\u009fb"'],
      ["a\u00a0b", '"a\u00a0b"'],
      ["a\u2028b", '"a\\u2028b"'],
      ["a\u2029b", '"a\\u2029b"'],
      ["\ufeffa", '"\\ufeffa"'],
      ["\ufffe", '"\\ufffe"'],
      ["a\uffffb", '"a\\uffffb"'],
      [`a${HIGH}`, '"a\\ud800"'],
      [`${LOW}a`, '"\\udc00a"'],
      [`${HIGH}${HIGH}`, '"\\ud800\\ud800"'],
    ]
    for (const [s, text] of cases) {
      writes(s, {}, text)
      writes(s, { string: "single" }, text)
      writes(s, { quote: "single" }, text)
    }
  })

  it("single and double for every one-line string when asked", () => {
    writes("a", { string: "single" }, "'a'")
    writes("it's", { string: "single" }, "'it''s'")
    writes("it's", { quote: "single" }, "it's")
    writes("it's: ok", { quote: "single" }, '"it\'s: ok"')
    writes('it\'s "ok": x', { quote: "single" }, "'it''s \"ok\": x'")
    writes("a", { string: "double" }, '"a"')
    writes('say "hi"', { string: "double" }, '"say \\"hi\\""')
    writes("a", { string: "plain" }, "a")
  })
})

describe("multi-line strings", () => {
  it("literal blocks with the chomping indicator the final line breaks need", () => {
    writes("a\nb", {}, "|-\n  a\n  b")
    writes("a\nb\n", {}, "|\n  a\n  b")
    writes("a\nb\n\n", {}, "|+\n  a\n  b\n")
    writes("a\n\n\n", {}, "|+\n  a\n\n")
    writes("\na", {}, "|-\n\n  a")
    writes("a\n\nb", {}, "|-\n  a\n\n  b")
    writes("a\n  b\n\tc", {}, "|-\n  a\n    b\n  \tc")
    writes("# a\n--- b\n...", {}, "|-\n  # a\n  --- b\n  ...")
    writes("a\nb", { indent: 4 }, "|-\n    a\n    b")
    writes("a\nb", { string: "single" }, "|-\n  a\n  b")
  })

  it("an indentation indicator when the first line with text starts with a space, except at the root", () => {
    writes(" a\nb", {}, "|2-\n   a\n  b")
    writes("\n  a\nb\n", { indent: 3 }, "|3\n\n     a\n   b")
    expect(stringify(" a\nb")).toBe('" a\\nb"\n')
    expect(stringify(" a\nb", { quote: "single", multiline: "folded" })).toBe('" a\\nb"\n')
  })

  it("folded blocks: an empty row where a line break would fold, more-indented lines kept", () => {
    writes("a\nb", { multiline: "folded" }, ">-\n  a\n\n  b")
    writes("a\n\nb\n", { multiline: "folded" }, ">\n  a\n\n\n  b")
    writes("a\n b\nc", { multiline: "folded" }, ">-\n  a\n   b\n  c")
    writes("a\n\tb\n\nc", { multiline: "folded" }, ">-\n  a\n  \tb\n\n  c")
    writes("\na\nb", { multiline: "folded" }, ">-\n\n  a\n\n  b")
    writes(" a\nb", { multiline: "folded" }, ">2-\n   a\n  b")
  })

  it("folded blocks fold long lines at single spaces when a line width is set", () => {
    const options = { multiline: "folded", lineWidth: 10 } as const
    writes("aaa bbb ccc ddd\nx", options, ">-\n  aaa bbb\n  ccc ddd\n\n  x")
    writes("aaaaaaaaaaaaaa bb\nx", options, ">-\n  aaaaaaaaaaaaaa\n  bb\n\n  x")
    writes("aaaaaaaaaaaaaa\nx", options, ">-\n  aaaaaaaaaaaaaa\n\n  x")
    writes("aa  bb\tcc dd ee ff gg\nx", options, ">-\n  aa  bb\tcc\n  dd ee ff\n  gg\n\n  x")
    writes(" aaaa bbbb cccc\nx", options, ">2-\n   aaaa bbbb cccc\n  x")
    for (const lineWidth of [0, -1, Infinity])
      writes("aaa bbb ccc ddd\nx", { multiline: "folded", lineWidth }, ">-\n  aaa bbb ccc ddd\n\n  x")
    writes("aaa bbb ccc\nx", { multiline: "folded", lineWidth: 5.9 }, ">-\n  aaa\n  bbb\n  ccc\n\n  x")
  })

  it("one-row double", () => {
    writes("a\nb", { multiline: "double" }, '"a\\nb"')
  })

  it("multi-row single and plain: a line break as an empty row", () => {
    writes("a\nb", { multiline: "single" }, "'a\n\n  b'")
    writes("it's\n\nb\n", { multiline: "single" }, "'it''s\n\n\n  b\n\n  '")
    writes("\na", { multiline: "single" }, "'\n\n  a'")
    writes("a\nb", { multiline: "plain" }, "a\n\n  b")
    writes("a b\n\nc", { multiline: "plain", indent: 3 }, "a b\n\n\n   c")
  })

  it("falls back to `quote`, then to double, where the style cannot write the value", () => {
    for (const multiline of ["literal", "folded", "single", "plain"] as const) {
      writes("a \nb", { multiline }, '"a \\nb"')
      writes("a\tb\t\nc", { multiline }, '"a\\tb\\t\\nc"')
      writes("a\u2028\nb", { multiline }, '"a\\u2028\\nb"')
      writes("a\ufffe\nb", { multiline }, '"a\\ufffe\\nb"')
      if (multiline === "single") continue
      writes("\n", { multiline }, '"\\n"')
      writes("\n\n", { multiline }, '"\\n\\n"')
    }
    writes("\n", { multiline: "single" }, "'\n\n  '")
    writes("\n\n", { multiline: "single" }, "'\n\n\n  '")
    writes("a\n b", { multiline: "single" }, '"a\\n b"')
    writes(" a\nb", { multiline: "plain", quote: "single" }, '" a\\nb"')
    writes("a\nb\n", { multiline: "plain", quote: "single" }, "'a\n\n  b\n\n  '")
    writes("a\n# b", { multiline: "plain", quote: "single" }, "'a\n\n  # b'")
    writes("a\n- b", { multiline: "plain" }, '"a\\n- b"')
    writes("a\nb: c", { multiline: "plain" }, '"a\\nb: c"')
    writes("a \nb", { multiline: "literal", quote: "single" }, '"a \\nb"')
    writes("a \nb", { multiline: "single", quote: "single" }, '"a \\nb"')
  })
})

describe("keys", () => {
  it("plain where safe, else `quote`; a key with a line break is one-row double", () => {
    expect(yamlKey("name")).toBe("name")
    expect(yamlKey("200")).toBe('"200"')
    expect(yamlKey("200", { quote: "single" })).toBe("'200'")
    expect(yamlKey("a: b")).toBe('"a: b"')
    expect(yamlKey("")).toBe('""')
    expect(yamlKey("<<")).toBe('"<<"')
    expect(yamlKey("a\nb", { quote: "single" })).toBe('"a\\nb"')
    expect(yamlKey("a", { key: "single" })).toBe("'a'")
    expect(yamlKey("a\u0000", { key: "single" })).toBe('"a\\u0000"')
    expect(yamlKey("a", { key: "double" })).toBe('"a"')
    expect(yamlKey("a: b", { key: "plain", quote: "single" })).toBe("'a: b'")
    for (const key of ["name", "200", "a: b", "", "<<", "a\nb", "__proto__", "yes"])
      for (const options of [{}, { quote: "single" }, { key: "single" }, { key: "double" }] as const) {
        const value = Object.defineProperty({}, key, { value: 1, enumerable: true })
        const text = stringify(value, options)
        expect([text, mismatch(text, value)]).toEqual([text, undefined])
      }
  })

  it("escapes non-printable characters in keys and values so this package's strict reader reads them back", () => {
    for (const s of ["\ufffe", "\uffff", "a\ufffeb", "\u0085", "\u007f", "\ufeff", HIGH, LOW, `${HIGH}a`])
      for (const options of [{}, { quote: "single" }, { key: "plain", string: "plain" }] as const) {
        const value = { [s]: s, k: [s, `${s}\nb`] }
        const text = stringify(value, options)
        expect([text, parse(text)]).toEqual([text, value])
      }
    expect(yamlKey("\ufffe", { quote: "single" })).toBe('"\\ufffe"')
    expect(stringify({ "\ufffe": "" }, { quote: "single" })).toBe("\"\\ufffe\": ''\n")
  })
})
