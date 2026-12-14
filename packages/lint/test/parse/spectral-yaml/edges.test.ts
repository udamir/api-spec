// Inputs written for every path of the parser: directives, tags (the explicit types of yaml-ast-parser's schema,
// their constructed values and TypeErrors), anchors, aliases, every scalar style and escape, broken collections,
// merge keys, duplicate and non-string keys, line breaks, documents. Each gives yaml-ast-parser's tree and errors
// (or the same TypeError) and the oracle's data, diagnostics and locations.

import { describe, expect, it } from "vite-plus/test"
import { parse } from "../../../src/parse/spectral-yaml/document.ts"
import { load } from "../../../src/parse/spectral-yaml/load.ts"
import { newOutcome, oldOutcome } from "./ast-oracle.ts"
import { compareParse } from "./differential.ts"

const same = (texts: readonly string[]): void => {
  for (const text of texts) {
    expect([text, newOutcome(text).lines]).toEqual([text, oldOutcome(text).lines])
    expect([text, compareParse(text)]).toEqual([text, []])
  }
}

describe("edges against yaml-ast-parser and the oracle", () => {
  it("directives", () => {
    same([
      "%YAML 1.2\n--- a\n",
      "%YAML 1.1\n--- a\n",
      "%YAML 2.0\n--- a\n",
      "%YAML 1.2\n%YAML 1.2\n--- a\n",
      "%YAML 1.2 x\n--- a\n",
      "%YAML 1.2 # comment\n--- a\n",
      "%TAG !e! tag:e,2000:\n--- !e!x a\n",
      "%TAG !e! tag:e,2000:\n%TAG !e! tag:f\n--- a\n",
      "%TAG bad x\n--- a\n",
      "%TAG !e!\n--- a\n",
      "%TAG !e! a,b\n--- a\n",
      "%FOO bar # c\n--- a\n",
      "%\n--- a\n",
      "%YAML 1.2\na\n",
      "%YAML",
      "%YAML x\n--- a\n",
      " %YAML 1.2\n--- a",
    ])
  })

  it("tags of the schema and their constructed values", () => {
    same([
      "!!str a",
      "a: !!str",
      "- !!str\n- b",
      "!!str *x",
      "a: !!seq\nb: 1",
      "- !!seq\n- b",
      "[!!seq]",
      "a: !!map\nb: 1",
      "a: !!omap\nb: 1",
      "!!omap [a]",
      "a: !!set\nb: 1",
      "!!set {a: 1}",
      "!!set [a]",
      "!!pairs\n- a: 1\n- b: 2\n",
      "!!pairs [ {a: 1}, {b: } ]",
      "!!pairs\n- a:\n",
      "!!pairs [a]",
      "!!pairs [~]",
      "!!pairs [{a: 1, b: 2}]",
      "!!pairs [[]]",
      "&p !!pairs [{a: 1}]",
      "x: !!pairs\n- !!seq\n  : 1\n",
      "x: !!pairs\n- !!js/undefined a: 1\n",
      "x: !!pairs\n- a: !!js/undefined b\n",
      "x: !!pairs\n- a: !!str\n",
      "a: !!pairs\nb: 1",
      "!!binary x",
      "a: !!binary\nb: 1",
      "!!js/regexp /a/",
      "- !!js/regexp /a/",
      "a: !!js/regexp\nb: 1",
      "- !!js/undefined x",
      "!!js/undefined x",
      "[!!js/undefined x]",
      "[a: !!js/undefined x]",
      "{a: !!js/undefined x}",
      "!!int 1",
      "!!null ~",
      "a: !!null\nb: 1",
      "a: &x !!null\nb: 1",
      "a: &x !!seq\nb: 1",
      "a: &x !!str\nb: 1",
      "a: !!merge\nb: 1",
      "!!float 1",
      "!!bool true",
      "!!timestamp 2001-01-01",
    ])
  })

  it("other tags", () => {
    same([
      "!include x",
      "a: !include\nb: 1",
      "- !include [a]",
      "!<?> a",
      "!<?> null",
      "!<?> [a]",
      "a: !<?>\nb: 1",
      "- &x a\n- !<?> *x",
      "- !<?> *nope",
      "!<tag:x> a",
      "!<abc",
      "!<a\nb> c",
      "!<!> a",
      "!e!x a",
      "!foo!bar a",
      "!a!b!c d",
      "!e,x a",
      "!e\\x a",
      "!! a",
      "! a",
      "!!str !!str a",
      "!<?> !<?> a",
      "a: !foo\nb: 1",
      "a: 2\r\t\n\n!foo x",
    ])
  })

  it("anchors and aliases", () => {
    same([
      "&a",
      "[&a ]",
      "&a &b x",
      "& x",
      "* x",
      "[*]",
      "*a",
      "&a x\n*a",
      "&hasOwnProperty a\n",
      "- &hasOwnProperty a\n- *b",
      "- &__proto__ a\n- *__proto__",
      "a: &x @",
      "*toString",
      "- &a !!str x\n- *a",
      "&a [*a]",
      "&a {x: *a}",
      "a: &a\n  b: *a\n  c: [*a]\n",
      "&b [&a [*b, *a]]",
      "- &a [1, &b [2, *a]]\n- *b\n- *a",
      "- &a x\n- &a y\n- *a",
      "&a [ &a x, *a ]",
    ])
  })

  it("quoted scalars and escapes", () => {
    same([
      '"\\u0041\\x41\\U0001F600\\t\\N\\_\\L\\P\\e\\0\\ \\"\\/\\\\\\a\\b\\v\\f\\r\\n"',
      '"\\u00ZZ x"\n',
      '"\\uZ"\n\n\n\n\n\n\n\n\n\n',
      'a: "\\x4Z"\nb: 1\n',
      '"\\xZ1 x"',
      '"\\q"',
      '"a\\\n  b"',
      '"a\\\tb"',
      '"\x01"',
      "'a\x01'",
      '"a\n--- b"',
      "'a\n--- b'",
      "'a\n... b'",
      '"a\n\n\n  b"',
      "'a\n  b\n\n c'",
      '"unterminated',
      "'unterminated",
      "a: 'it''s'",
      "'''",
      '"\\ud83d\\ude00"',
    ])
  })

  it("plain scalars", () => {
    same([
      "a\x01b",
      "a\u0085b",
      "a: b\x7f",
      "a: \ud800",
      "a: x\n  y\n\n  z",
      "a: x\n  \x01y",
      "a: x #c",
      "a: x:y",
      "a: x\t#c",
      "[a:b, c]",
      "{a: b}: c",
      "--- a\n...\n--- b",
      "-a",
      "?a",
      "- -\n- ?",
      "a: -\n",
      "[-, ?]",
      "[a, ---]",
      "x\n---y",
      "a: é\n",
      "a: b\n\n\n  c\nd: e",
    ])
  })

  it("block collections", () => {
    same([
      "? a\n: b\n? c",
      "a:\n  ? b\n  : c",
      "? a\n? b\n: c",
      ": a",
      "a:b: c",
      "a: b\nc",
      "a\nb: c",
      "a: b\n c: d",
      "- a\n - b",
      "- a\n- b\n  c",
      "-\n-\n",
      "- - a\n  - b",
      "a:\n- b\n- c",
      "a:\n  - b\n -c",
      "a: b\n  - c",
      "? - a\n  - b\n: c",
      "a: &x\n  b: c",
      "a:\n  b:\n    c: d\n  e: f\ng: h",
      "a: 1\n---\n",
    ])
  })

  it("flow collections", () => {
    same([
      "a: [b\n",
      "a: {b: c",
      "[a, b",
      "{a: b",
      "[a b]",
      "[? a : b]",
      "[? a]",
      "[a: b, c]",
      "[a: ]",
      "[:]",
      "[!!js/undefined a: b]",
      "[? !!js/undefined a]",
      " [:",
      "[:",
      "&",
      "[&",
      "{? a}",
      "{a, b: c}",
      "[*a]",
      "[a,,b]",
      "{a: [b, {c: d}]}",
      "[\n a,\n b\n]",
      "{a: b,\nc: d}",
      "[a\n: b]",
      "- [a, b]: c",
      "[[[[a]]]]",
      "&x [a, &y [b, *x]",
    ])
  })

  it("block scalars", () => {
    same([
      "a: |\n  x\n\n  y\n",
      "a: >\n  x\n\n  y\n   z\n  w\n",
      "a: |-\n x\n",
      "a: |+\n x\n\n",
      "a: |2\n   x\n",
      "a: |0\n x",
      "a: |++\n x",
      "a: |22\n x",
      "a: >-1\n x",
      "a: | # c\n x",
      "a: |x\n y",
      "a: >\n\n x\n\n\n",
      "a: |\n x\n  y\n z",
      "a: >\n x\n   y\n z\n",
      "a: >\n  x\n  \ty\n",
      "a: |\n  x\x01\n",
      "a: >+\n\n",
      "- |\n x\n- >\n y",
      "a: |\n  x  \n  ",
    ])
  })

  it("white space, line breaks and documents", () => {
    same([
      "a:\tb",
      "\ta: b",
      "a: b\t\n",
      "a: b\r\nc: d\r\n",
      "a: b\rc: d",
      "a: b\u2028c",
      "a\n---\nb",
      "--- a\n--- b",
      "a\n...\n",
      "...\n",
      "---\n",
      "--- |\n x\n",
      "\uFEFFa: b",
      "",
      " ",
      "  \n",
      "# c",
      "\n\n",
      "a # c\n# d\n",
    ])
  })

  it("keys, merge keys and the walk", () => {
    same([
      "a: 1\na: 2",
      "1: a",
      "~: a",
      "null: a",
      "true: a",
      "1.5: a",
      "0x1F: a",
      "'1': a",
      "[a]: b",
      "{a: 1}: b",
      "? [a]\n: b",
      "*x : b",
      "<<: *x",
      "a: &a {x: 1}\nb:\n  <<: *a\n  y: 2",
      "a: &a {x: 1}\nb: &b {y: 2}\nc: {<<: [*a, *b], x: 3}",
      "<<: [~]",
      "<<: 'str'",
      "<<: [1, 'ab']",
      "a: &a [1]\nb: {<<: *a}",
      "a: &a {x: 1}\nb: {x: 0, <<: *a, x: 2}",
      "0: a\n1: b\na: c\n0: d",
      "b: 1\n2: c\na: d\nb: e",
      "a: 1\nb: 2\na: 3\nb: 4",
      "__proto__: 1",
      "$ref: x",
      "a: &a {x: 1}\nb: &b {<<: *a}\nc: {<<: *b}",
      "a: &s [x]\nb: {<<: *s}",
      "<<: &s [*s]",
      "&m {<<: [*m]}",
      "a: &a {k: 1}\nb: [*a, *a]\nc: {<<: [*a]}",
      "x: &x [1, 2]\ny: [*x, {<<: *x}]",
      "a: 0xAf\nb: 0x1f\nc: 0xG\nd: 0b10\ne: 0b1_0",
      "? !!map\n: x\n",
      "? !!seq\n: x\n",
      "? !!js/regexp\n: x\n",
      "? !!str a\n: x\n",
      "a: &a {x: *nope}\nb: {<<: *a}",
      "a: &a {x: *a}\nb: {<<: *a}",
      "a: &a [*a, {y: *a}]\nb: {<<: *a}",
      `s:\n${Array.from({ length: 40 }, (_, i) => `- {k${i}: 1, k${i}: 2}`).join("\n")}`,
      "a\n---",
      "a: 07\nb: 0_7\nc: +\nd: 1:\ne: 1:2\nf: -1:30:59",
      "a: &a {x: {y: 1}}\nb: {<<: *a}",
      "a: &a {x: &b [*b, 1]}\nb: {<<: *a}",
      "a: &a {x: [1, {y: 2}]}\nb: {<<: *a}",
      "a: b\n--- |",
      "a: 0_\nb: 0_8\nc: 0b\nd: 0x\ne: 0b12\nf: 1:30\ng: 1:70\nh: _1\ni: -_1\nj: 08\nk: 0o\nl: 1_000\nm: +0\nn: -\no: 07:30",
      "a: 9007199254740993\nb: -0\nc: .inf\nd: -.Inf\ne: .nan\nf: 0o17\ng: 0x1F\nh: 1e3\ni: True\nj: ~\nk:",
    ])
  })
})

describe("where yaml-ast-parser never returns", () => {
  it("ends at the end of the text after a hexadecimal escape that runs past it", () => {
    // yaml-ast-parser loops forever on these (the adapters pad such texts, see @api-spec/lint's adapters)
    for (const text of ['"\\uZZZZ x"', 'a: "\\uZ"']) {
      expect(parse(text).errors.map((error) => error.reason)).toContain(
        "unexpected end of the stream within a double quoted scalar",
      )
    }
  })
})

describe("the API", () => {
  it("gives keys only for objects of the data", () => {
    const doc = parse("1: a\nb: [x]\n0: c\n")
    expect(doc.keys(doc.data)).toEqual(["1", "b", "0"])
    expect(doc.keys((doc.data as { b: unknown }).b)).toBeUndefined()
    expect(doc.keys("x")).toBeUndefined()
    expect(doc.keys(null)).toBeUndefined()
  })

  it("gives the deepest nesting of the data read as a tree, aliases where they are used", () => {
    const depths = [
      "a",
      "a: 1",
      "[[1]]",
      "{a: {b: [1]}}",
      "a: &x [[1]]\nb: [*x]\nc: *x",
      "a0: &a0 x\na1: &a1 [*a0]\na2: [*a1, *a1]",
    ]
    expect(depths.map((text) => parse(text).depth)).toEqual([0, 1, 2, 3, 4, 3])
  })

  it("parses a text without a document", () => {
    const doc = parse("")
    expect([doc.root, doc.data, doc.errors, doc.locate([], true)]).toEqual([undefined, undefined, [], undefined])
    expect(load("   ").root).toBeUndefined()
  })
})
