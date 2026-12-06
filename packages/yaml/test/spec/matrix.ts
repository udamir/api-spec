// The coverage matrix of the YAML 1.2.2 specification (https://yaml.org/spec/1.2.2/): one row per production [1] to
// [211] and one per requirement of the chapters that are not productions (the information models and processes of
// chapter 3, character sets and encodings, directives, tags, streams, schemas, the writer's duties). A row is covered
// by the numbered examples it lists (each tested in `examples.test.ts`) and by its own cases, run in
// `matrix.test.ts`: a stream and the data of its documents, the error code `parse` throws, the warnings
// `parseDocument` reports, or a value `stringify` writes and the text it writes.

import { isDeepStrictEqual } from "node:util"
import { parse, parseDocument, type ParseOptions } from "../../src/index.ts"

/** A case of a row. */
export interface Case {
  /** The stream (a string, or its bytes). */
  readonly yaml: string | Uint8Array
  readonly options?: ParseOptions
  /** The data of its documents (`parse` with `all: true`). */
  readonly docs?: readonly unknown[]
  /** The code of the error `parse` throws. */
  readonly error?: string
  /** The codes of the warnings `parseDocument` reports for the first document. */
  readonly warnings?: readonly string[]
}

/** A case of the writer: `stringify(value)` is `text` (when given) and reads back as `value` (or `back`). */
export interface WriteCase {
  readonly write: unknown
  readonly text?: string
  readonly back?: unknown
}

export interface Row {
  /** `[n]` for a production, the section number for a requirement. */
  readonly id: string
  readonly section: string
  /** The production's name, or what the requirement says. */
  readonly requirement: string
  readonly examples?: readonly string[]
  readonly cases?: readonly (Case | WriteCase)[]
  /** Checks of what data equality cannot see (identity, cycles). */
  readonly checks?: readonly (() => void)[]
}

/** A stream whose documents read as `docs`. */
const ok = (yaml: string | Uint8Array, ...docs: unknown[]): Case => ({ yaml, docs })
/** The same with options. */
const okWith = (options: ParseOptions, yaml: string | Uint8Array, ...docs: unknown[]): Case => ({ yaml, options, docs })
/** A stream `parse` rejects with `error`. */
const bad = (yaml: string | Uint8Array, error: string, options?: ParseOptions): Case =>
  options === undefined ? { yaml, error } : { yaml, error, options }
/** A stream whose first document `parseDocument` reads with `warnings`, and whose documents read as `docs`. */
const warns = (yaml: string, warnings: readonly string[], ...docs: unknown[]): Case => ({ yaml, warnings, docs })
const maps = { maps: true } as const

/** Throws unless `actual` is `expected` (for the checks of a row). */
const same = (actual: unknown, expected: unknown): void => {
  if (!isDeepStrictEqual(actual, expected))
    throw new Error(`${JSON.stringify(actual)} is not ${JSON.stringify(expected)}`)
}

/** The productions: number, name, section, the examples whose legends show it. */
const PRODUCTION_LIST: readonly (readonly [number, string, string, (readonly string[])?])[] = [
  [1, "c-printable", "5.1"],
  [2, "nb-json", "5.1"],
  [3, "c-byte-order-mark", "5.2", ["5.1"]],
  [4, "c-sequence-entry", "5.3", ["5.3"]],
  [5, "c-mapping-key", "5.3", ["5.3"]],
  [6, "c-mapping-value", "5.3", ["5.3"]],
  [7, "c-collect-entry", "5.3", ["5.4"]],
  [8, "c-sequence-start", "5.3", ["5.4", "7.13"]],
  [9, "c-sequence-end", "5.3", ["5.4", "7.13"]],
  [10, "c-mapping-start", "5.3", ["5.4", "7.15"]],
  [11, "c-mapping-end", "5.3", ["5.4", "7.15"]],
  [12, "c-comment", "5.3", ["5.5"]],
  [13, "c-anchor", "5.3", ["5.6"]],
  [14, "c-alias", "5.3", ["5.6"]],
  [15, "c-tag", "5.3", ["5.6"]],
  [16, "c-literal", "5.3", ["5.7"]],
  [17, "c-folded", "5.3", ["5.7"]],
  [18, "c-single-quote", "5.3", ["5.8"]],
  [19, "c-double-quote", "5.3", ["5.8"]],
  [20, "c-directive", "5.3", ["5.9"]],
  [21, "c-reserved", "5.3"],
  [22, "c-indicator", "5.3"],
  [23, "c-flow-indicator", "5.3"],
  [24, "b-line-feed", "5.4"],
  [25, "b-carriage-return", "5.4"],
  [26, "b-char", "5.4"],
  [27, "nb-char", "5.4"],
  [28, "b-break", "5.4", ["5.11"]],
  [29, "b-as-line-feed", "5.4", ["8.4", "8.12"]],
  [30, "b-non-content", "5.4", ["8.4"]],
  [31, "s-space", "5.5", ["5.12"]],
  [32, "s-tab", "5.5", ["5.12"]],
  [33, "s-white", "5.5"],
  [34, "ns-char", "5.5"],
  [35, "ns-dec-digit", "5.6"],
  [36, "ns-hex-digit", "5.6"],
  [37, "ns-ascii-letter", "5.6"],
  [38, "ns-word-char", "5.6"],
  [39, "ns-uri-char", "5.6"],
  [40, "ns-tag-char", "5.6"],
  [41, "c-escape", "5.7"],
  [42, "ns-esc-null", "5.7"],
  [43, "ns-esc-bell", "5.7"],
  [44, "ns-esc-backspace", "5.7"],
  [45, "ns-esc-horizontal-tab", "5.7"],
  [46, "ns-esc-line-feed", "5.7"],
  [47, "ns-esc-vertical-tab", "5.7"],
  [48, "ns-esc-form-feed", "5.7"],
  [49, "ns-esc-carriage-return", "5.7"],
  [50, "ns-esc-escape", "5.7"],
  [51, "ns-esc-space", "5.7"],
  [52, "ns-esc-double-quote", "5.7"],
  [53, "ns-esc-slash", "5.7"],
  [54, "ns-esc-backslash", "5.7"],
  [55, "ns-esc-next-line", "5.7"],
  [56, "ns-esc-non-breaking-space", "5.7"],
  [57, "ns-esc-line-separator", "5.7"],
  [58, "ns-esc-paragraph-separator", "5.7"],
  [59, "ns-esc-8-bit", "5.7"],
  [60, "ns-esc-16-bit", "5.7"],
  [61, "ns-esc-32-bit", "5.7"],
  [62, "c-ns-esc-char", "5.7", ["5.13"]],
  [63, "s-indent", "6.1", ["6.1", "6.2", "6.4", "6.12", "8.2", "8.14", "8.16"]],
  [64, "s-indent-less-than", "6.1"],
  [65, "s-indent-less-or-equal", "6.1"],
  [66, "s-separate-in-line", "6.2", ["6.3", "6.12"]],
  [67, "s-line-prefix", "6.3"],
  [68, "s-block-line-prefix", "6.3", ["6.4"]],
  [69, "s-flow-line-prefix", "6.3", ["6.4"]],
  [70, "l-empty", "6.4", ["6.5", "8.12"]],
  [71, "b-l-trimmed", "6.5", ["6.6"]],
  [72, "b-as-space", "6.5", ["6.6"]],
  [73, "b-l-folded", "6.5", ["6.7"]],
  [74, "s-flow-folded", "6.5", ["6.8", "7.5"]],
  [75, "c-nb-comment-text", "6.6", ["6.9"]],
  [76, "b-comment", "6.6", ["6.9"]],
  [77, "s-b-comment", "6.6", ["6.9", "6.10", "6.11"]],
  [78, "l-comment", "6.6", ["6.10", "6.11"]],
  [79, "s-l-comments", "6.6", ["6.11"]],
  [80, "s-separate", "6.7"],
  [81, "s-separate-lines", "6.7", ["6.12"]],
  [82, "l-directive", "6.8"],
  [83, "ns-reserved-directive", "6.8", ["6.13"]],
  [84, "ns-directive-name", "6.8", ["6.13"]],
  [85, "ns-directive-parameter", "6.8", ["6.13"]],
  [86, "ns-yaml-directive", "6.8.1", ["6.14"]],
  [87, "ns-yaml-version", "6.8.1", ["6.14"]],
  [88, "ns-tag-directive", "6.8.2", ["6.16"]],
  [89, "c-tag-handle", "6.8.2.1", ["6.16"]],
  [90, "c-primary-tag-handle", "6.8.2.1", ["6.18"]],
  [91, "c-secondary-tag-handle", "6.8.2.1", ["6.19"]],
  [92, "c-named-tag-handle", "6.8.2.1", ["6.20"]],
  [93, "ns-tag-prefix", "6.8.2.2", ["6.16"]],
  [94, "c-ns-local-tag-prefix", "6.8.2.2", ["6.21"]],
  [95, "ns-global-tag-prefix", "6.8.2.2", ["6.22"]],
  [96, "c-ns-properties", "6.9", ["6.23"]],
  [97, "c-ns-tag-property", "6.9.1", ["6.23"]],
  [98, "c-verbatim-tag", "6.9.1", ["6.24"]],
  [99, "c-ns-shorthand-tag", "6.9.1", ["6.26"]],
  [100, "c-non-specific-tag", "6.9.1", ["6.28"]],
  [101, "c-ns-anchor-property", "6.9.2", ["6.23", "6.29"]],
  [102, "ns-anchor-char", "6.9.2"],
  [103, "ns-anchor-name", "6.9.2", ["6.29", "7.1"]],
  [104, "c-ns-alias-node", "7.1", ["7.1"]],
  [105, "e-scalar", "7.2", ["7.2"]],
  [106, "e-node", "7.2", ["7.3", "7.16", "7.17", "7.18", "7.21", "8.17"]],
  [107, "nb-double-char", "7.3.1"],
  [108, "ns-double-char", "7.3.1"],
  [109, "c-double-quoted", "7.3.1", ["7.4"]],
  [110, "nb-double-text", "7.3.1"],
  [111, "nb-double-one-line", "7.3.1", ["7.4"]],
  [112, "s-double-escaped", "7.3.1", ["7.5"]],
  [113, "s-double-break", "7.3.1"],
  [114, "nb-ns-double-in-line", "7.3.1", ["7.6"]],
  [115, "s-double-next-line", "7.3.1", ["7.6"]],
  [116, "nb-double-multi-line", "7.3.1"],
  [117, "c-quoted-quote", "7.3.2", ["7.7"]],
  [118, "nb-single-char", "7.3.2"],
  [119, "ns-single-char", "7.3.2"],
  [120, "c-single-quoted", "7.3.2", ["7.8"]],
  [121, "nb-single-text", "7.3.2"],
  [122, "nb-single-one-line", "7.3.2", ["7.8"]],
  [123, "nb-ns-single-in-line", "7.3.2", ["7.9"]],
  [124, "s-single-next-line", "7.3.2", ["7.9"]],
  [125, "nb-single-multi-line", "7.3.2"],
  [126, "ns-plain-first", "7.3.3", ["7.10"]],
  [127, "ns-plain-safe", "7.3.3"],
  [128, "ns-plain-safe-out", "7.3.3"],
  [129, "ns-plain-safe-in", "7.3.3"],
  [130, "ns-plain-char", "7.3.3", ["7.10"]],
  [131, "ns-plain", "7.3.3"],
  [132, "nb-ns-plain-in-line", "7.3.3", ["7.12"]],
  [133, "ns-plain-one-line", "7.3.3", ["7.11"]],
  [134, "s-ns-plain-next-line", "7.3.3", ["7.12"]],
  [135, "ns-plain-multi-line", "7.3.3"],
  [136, "in-flow", "7.4"],
  [137, "c-flow-sequence", "7.4.1"],
  [138, "ns-s-flow-seq-entries", "7.4.1"],
  [139, "ns-flow-seq-entry", "7.4.1", ["7.13"]],
  [140, "c-flow-mapping", "7.4.2"],
  [141, "ns-s-flow-map-entries", "7.4.2"],
  [142, "ns-flow-map-entry", "7.4.2", ["7.15"]],
  [143, "ns-flow-map-explicit-entry", "7.4.2", ["7.16", "7.20"]],
  [144, "ns-flow-map-implicit-entry", "7.4.2", ["7.16"]],
  [145, "ns-flow-map-yaml-key-entry", "7.4.2"],
  [146, "c-ns-flow-map-empty-key-entry", "7.4.2"],
  [147, "c-ns-flow-map-separate-value", "7.4.2", ["7.17"]],
  [148, "c-ns-flow-map-json-key-entry", "7.4.2"],
  [149, "c-ns-flow-map-adjacent-value", "7.4.2", ["7.18"]],
  [150, "ns-flow-pair", "7.4.2", ["7.14", "7.19"]],
  [151, "ns-flow-pair-entry", "7.4.2"],
  [152, "ns-flow-pair-yaml-key-entry", "7.4.2"],
  [153, "c-ns-flow-pair-json-key-entry", "7.4.2"],
  [154, "ns-s-implicit-yaml-key", "7.4.2", ["7.21"]],
  [155, "c-s-implicit-json-key", "7.4.2", ["7.21"]],
  [156, "ns-flow-yaml-content", "7.5", ["7.23"]],
  [157, "c-flow-json-content", "7.5", ["7.23"]],
  [158, "ns-flow-content", "7.5"],
  [159, "ns-flow-yaml-node", "7.5", ["7.17", "7.24"]],
  [160, "c-flow-json-node", "7.5", ["7.18", "7.24"]],
  [161, "ns-flow-node", "7.5", ["7.14"]],
  [162, "c-b-block-header", "8.1.1", ["8.1"]],
  [163, "c-indentation-indicator", "8.1.1.1", ["8.2"]],
  [164, "c-chomping-indicator", "8.1.1.2"],
  [165, "b-chomped-last", "8.1.1.2", ["8.8", "8.13"]],
  [166, "l-chomped-empty", "8.1.1.2", ["8.8", "8.13"]],
  [167, "l-strip-empty", "8.1.1.2", ["8.5", "8.6"]],
  [168, "l-keep-empty", "8.1.1.2", ["8.5", "8.6"]],
  [169, "l-trail-comments", "8.1.1.2", ["8.5"]],
  [170, "c-l+literal", "8.1.2", ["8.7", "8.21"]],
  [171, "l-nb-literal-text", "8.1.2", ["8.8"]],
  [172, "b-nb-literal-next", "8.1.2", ["8.8"]],
  [173, "l-literal-content", "8.1.2"],
  [174, "c-l+folded", "8.1.3", ["8.9", "8.21"]],
  [175, "s-nb-folded-text", "8.1.3", ["8.10"]],
  [176, "l-nb-folded-lines", "8.1.3", ["8.10"]],
  [177, "s-nb-spaced-text", "8.1.3", ["8.11"]],
  [178, "b-l-spaced", "8.1.3"],
  [179, "l-nb-spaced-lines", "8.1.3", ["8.11"]],
  [180, "l-nb-same-lines", "8.1.3"],
  [181, "l-nb-diff-lines", "8.1.3"],
  [182, "l-folded-content", "8.1.3"],
  [183, "l+block-sequence", "8.2.1", ["8.22"]],
  [184, "c-l-block-seq-entry", "8.2.1", ["8.14"]],
  [185, "s-l+block-indented", "8.2.1"],
  [186, "ns-l-compact-sequence", "8.2.1", ["8.15"]],
  [187, "l+block-mapping", "8.2.2", ["8.22"]],
  [188, "ns-l-block-map-entry", "8.2.2", ["8.16"]],
  [189, "c-l-block-map-explicit-entry", "8.2.2"],
  [190, "c-l-block-map-explicit-key", "8.2.2", ["8.17"]],
  [191, "l-block-map-explicit-value", "8.2.2", ["8.17"]],
  [192, "ns-l-block-map-implicit-entry", "8.2.2"],
  [193, "ns-s-block-map-implicit-key", "8.2.2", ["8.18"]],
  [194, "c-l-block-map-implicit-value", "8.2.2", ["8.18"]],
  [195, "ns-l-compact-mapping", "8.2.2", ["8.15", "8.19"]],
  [196, "s-l+block-node", "8.2.3", ["8.15"]],
  [197, "s-l+flow-in-block", "8.2.3", ["8.20"]],
  [198, "s-l+block-in-block", "8.2.3", ["8.20"]],
  [199, "s-l+block-scalar", "8.2.3"],
  [200, "s-l+block-collection", "8.2.3", ["8.22"]],
  [201, "seq-space", "8.2.3"],
  [202, "l-document-prefix", "9.1.1", ["9.1"]],
  [203, "c-directives-end", "9.1.2", ["9.2"]],
  [204, "c-document-end", "9.1.2", ["9.2"]],
  [205, "l-document-suffix", "9.1.2", ["9.2", "9.6"]],
  [206, "c-forbidden", "9.1.2"],
  [207, "l-bare-document", "9.1.3", ["9.3"]],
  [208, "l-explicit-document", "9.1.4", ["9.4", "9.5", "9.6"]],
  [209, "l-directive-document", "9.1.5"],
  [210, "l-any-document", "9.2", ["9.6"]],
  [211, "l-yaml-stream", "9.2"],
]

/** The cases of the productions, by number (those no example shows have cases; some others too). */
const PRODUCTION_CASES: Readonly<Record<number, readonly Case[]>> = {
  1: [
    ok("a\u0085b é ☺ 😀\tc", "a\u0085b é ☺ 😀\tc"),
    bad("a\u0001", "invalid-character"),
    bad("a\u007f", "invalid-character"),
    bad("a\u0080", "invalid-character"),
    bad("a\ufffe", "invalid-character"),
    bad("a\ud800b", "invalid-character"),
    bad("# a\u0007\n", "invalid-character"),
    bad("|\n a\u0007\n", "invalid-character"),
    bad("&a\u0007 b", "invalid-character"),
    bad("%FOO a\u0007\n--- b", "invalid-character"),
  ],
  2: [
    ok('"a\u007f\u0080\u009f\ufeff\ud800\ufffe\tb"', "a\u007f\u0080\u009f\ufeff\ud800\ufffe\tb"),
    ok("'a\u007f\u0085b'", "a\u007f\u0085b"),
    bad('"a\u0001b"', "invalid-character"),
    bad("'a\u001bb'", "invalid-character"),
  ],
  21: [bad("@a", "unexpected-character"), bad("a: `b", "unexpected-character"), ok("a@b`", "a@b`")],
  22: [
    ok("[-a, ?a, :a, a#b]", ["-a", "?a", ":a", "a#b"]),
    ok("- -a\n- ?b\n- :c", ["-a", "?b", ":c"]),
    bad("a: %b", "unexpected-character"),
    bad("a: |b", "invalid-block-header"),
    bad("a: }", "unexpected-character"),
  ],
  23: [ok("a: b,c[d]{e}", { a: "b,c[d]{e}" }), ok("[b,c, {d: e}]", ["b", "c", { d: "e" }])],
  24: [ok("- a\n- b\n", ["a", "b"])],
  25: [ok("- a\r- b\r", ["a", "b"])],
  26: [ok("- a\r\n- b\r\n", ["a", "b"]), ok("a: |\r\n  x\r  y\n", { a: "x\ny\n" })],
  27: [ok("a\u0085b\u2028c", "a\u0085b\u2028c"), bad("a\ufeffb", "invalid-character")],
  33: [ok("a:\tb\t#\tc", { a: "b" }), ok("[\ta\t,\tb\t]", ["a", "b"])],
  34: [ok("a\u00a0b: c\u3000d", { "a\u00a0b": "c\u3000d" })],
  35: [ok('"\\x30\\u0039"', "09"), bad("%YAML 1.x\n--- a", "invalid-directive")],
  36: [ok('"\\x4a\\x4A\\u00e9"', "JJé"), bad('"\\x4g"', "invalid-escape")],
  37: [ok("%TAG !Ab! tag:example.com,2000:\n--- !Ab!x y", "y")],
  38: [
    ok("%TAG !a-1! tag:example.com,2000:\n--- !a-1!x y", "y"),
    bad("%TAG !a_1! tag:x,1:\n--- a", "invalid-directive"),
  ],
  39: [
    ok("!<tag:example.com,2000:a/b?c=d&e;f+$g,h_i.j!k~l*m'n(o)p[q]r#s%20> x", "x"),
    bad("!<tag:example.com,2000:a^b> x", "invalid-tag"),
  ],
  40: [ok("[ !x, !y a ]", ["", "a"]), ok("%TAG !e! tag:yaml.org,2002:\n--- !e!%69nt 12", 12)],
  41: [ok('"\\\\"', "\\"), bad('"\\c"', "invalid-escape")],
  42: [ok('"\\0"', "\0")],
  43: [ok('"\\a"', "\u0007")],
  44: [ok('"\\b"', "\b")],
  45: [ok('"\\t\\\t"', "\t\t")],
  46: [ok('"\\n"', "\n")],
  47: [ok('"\\v"', "\v")],
  48: [ok('"\\f"', "\f")],
  49: [ok('"\\r"', "\r")],
  50: [ok('"\\e"', "\u001b")],
  51: [ok('"\\ "', " ")],
  52: [ok('"\\""', '"')],
  53: [ok('"\\/"', "/")],
  54: [ok('"\\\\"', "\\")],
  55: [ok('"\\N"', "\u0085")],
  56: [ok('"\\_"', "\u00a0")],
  57: [ok('"\\L"', "\u2028")],
  58: [ok('"\\P"', "\u2029")],
  59: [ok('"\\x41"', "A"), bad('"\\x4"', "invalid-escape")],
  60: [ok('"\\u263A"', "☺"), bad('"\\u263"', "invalid-escape")],
  61: [ok('"\\U0001F600"', "😀"), bad('"\\U0001F60"', "invalid-escape")],
  64: [ok('a: "x\n\n  y"', { a: "x\ny" }), ok("a: |\n  x\n \n  y\n", { a: "x\n\ny\n" })],
  65: [ok("a: >\n  x\n\n  y\n", { a: "x\ny\n" }), ok("- |\n x\n\n- y", ["x\n", "y"])],
  67: [ok('a: "x\n    y"', { a: "x y" }), ok("a: x\n  y", { a: "x y" }), ok("[x,\n y]", ["x", "y"])],
  80: [ok("[a,\n  # c\n  b]", ["a", "b"]), ok("{ a:\n  b }", { a: "b" }), ok("&a\n  !!str\n  x", "x")],
  82: [ok("%YAML 1.2\n%TAG !e! tag:example.com,2000:\n--- !e!x a", "a")],
  102: [
    ok("- &a:b x\n- *a:b", ["x", "x"]),
    ok("- &é x\n- *é", ["x", "x"]),
    ok("[&a b, *a]", ["b", "b"]),
    bad("&a\u0001 x", "invalid-character"),
    bad("& x", "invalid-anchor"),
  ],
  107: [ok('"a\tb"', "a\tb")],
  108: [ok('"a\'b"', "a'b"), ok('" a "', " a ")],
  110: [ok('{"a b": c}', { "a b": "c" }), bad('"a\nb": c', "unexpected-indicator")],
  113: [ok('"a\\\n  b"', "ab"), ok('"a\\\n\n  b"', "a\nb")],
  116: [ok('"a\n  b\n\n  c\n  "', "a b\nc ")],
  118: [ok("'a\tb'", "a\tb")],
  119: [ok("'a''b'", "a'b"), ok("' a '", " a ")],
  121: [ok("{'a b': c}", { "a b": "c" }), bad("'a\nb': c", "unexpected-indicator")],
  125: [ok("'a\n  b\n\n  c'", "a b\nc")],
  127: [ok("a: b:c", { a: "b:c" }), ok("[b:c]", ["b:c"])],
  128: [ok("a: b]c, d}", { a: "b]c, d}" })],
  129: [ok("{a: b, c: d}", { a: "b", c: "d" }), ok("[b, c]", ["b", "c"]), bad("[a]b]", "expected-document-start")],
  131: [ok("a b c", "a b c"), ok("[a b]", ["a b"])],
  135: [ok("a\n b\n\n c\n", "a b\nc"), ok("- a\n  b", ["a b"])],
  136: [ok("[[a, b], {c: [d]}]", [["a", "b"], { c: ["d"] }])],
  137: [ok("[a, b]", ["a", "b"]), ok("[]", []), ok("[a, b, ]", ["a", "b"]), bad("[a, b", "unclosed-flow")],
  138: [ok("[a ,b]", ["a", "b"]), bad("[,]", "expected-node"), bad("[a,,b]", "expected-node")],
  140: [ok("{a: b}", { a: "b" }), ok("{}", {}), ok("{a: b,}", { a: "b" }), bad("{a: b", "unclosed-flow")],
  141: [ok("{a: b ,c: d}", { a: "b", c: "d" }), bad("{,}", "expected-node")],
  145: [ok("{a: b, c}", { a: "b", c: null })],
  146: [okWith(maps, "{: b}", new Map([[null, "b"]])), ok("{: b}", { "": "b" })],
  148: [ok('{"a":b, "c": d}', { a: "b", c: "d" }), ok('{"a":}', { a: null })],
  151: [ok("[a: b, c]", [{ a: "b" }, "c"])],
  152: [ok("[a b: c]", [{ "a b": "c" }]), ok("[: c]", [{ "": "c" }])],
  153: [ok('["a":b]', [{ a: "b" }]), okWith(maps, "[[a]: b]", [new Map([[["a"], "b"]])])],
  158: [ok("[a, 'b', \"c\", [d], {e: f}]", ["a", "b", "c", ["d"], { e: "f" }])],
  164: [ok("- |-\n  a\n- |+\n  b\n\n- |\n  c\n\n", ["a", "b\n\n", "c\n"])],
  173: [ok("|\n  a\n\n  b\n", "a\n\nb\n")],
  178: [ok(">\n  a\n    b\n  c\n", "a\n  b\nc\n")],
  180: [ok(">\n a\n b\n", "a b\n")],
  181: [ok(">\n a\n\n b\n", "a\nb\n")],
  182: [ok(">\n a\n b\n\n c\n", "a b\nc\n")],
  185: [ok("- - a\n  - b\n- c: d\n  e: f", [["a", "b"], { c: "d", e: "f" }])],
  189: [ok("? a\n: b\n? c", { a: "b", c: null })],
  192: [ok("a: b\nc:", { a: "b", c: null }), okWith(maps, ": b", new Map([[null, "b"]]))],
  199: [ok("a: !!str |\n  x\n", { a: "x\n" }), ok("- &x >-\n  y\n- *x", ["y", "y"])],
  201: [ok("a:\n- b\n- c", { a: ["b", "c"] }), ok("- - a\n  - b", [["a", "b"]])],
  206: [
    ok("a\n---\nb", "a", "b"),
    ok("a\n...\nb", "a", "b"),
    bad('"a\n---\n"', "unterminated-scalar"),
    ok("a\n --- b", "a --- b"),
  ],
  209: [ok("%YAML 1.2\n--- a\n...\n%YAML 1.2\n--- b", "a", "b"), bad("%YAML 1.2\na", "expected-document-start")],
  211: [
    ok(""),
    ok("a\n...\nb\n---\nc\n", "a", "b", "c"),
    ok("--- a\n--- b\n...\n", "a", "b"),
    ok("a\n%YAML 1.2\n--- b", "a %YAML 1.2", "b"),
    bad("[a]\n%YAML 1.2\n--- b", "directive-in-document"),
  ],
}

/** One row per production, with its examples and cases. */
export const PRODUCTIONS: readonly Row[] = PRODUCTION_LIST.map(([n, name, section, examples]) => {
  const cases = PRODUCTION_CASES[n]
  return {
    id: `[${n}]`,
    section,
    requirement: name,
    ...(examples === undefined ? {} : { examples }),
    ...(cases === undefined ? {} : { cases }),
  }
})

/** `text` in UTF-16 or UTF-32, either byte order, with a byte order mark when `bom`. */
const encoded = (text: string, unit: 2 | 4, little: boolean, bom: boolean): Uint8Array => {
  const points: number[] = []
  const full = bom ? `\ufeff${text}` : text
  for (let i = 0; i < full.length; i++) {
    const code = full.codePointAt(i) ?? 0
    points.push(code)
    if (code > 0xffff) i++
  }
  const codes = points.flatMap((code): number[] => {
    if (unit === 4) return [code]
    return code > 0xffff ? [0xd800 + ((code - 0x10000) >> 10), 0xdc00 + ((code - 0x10000) & 0x3ff)] : [code]
  })
  const bytes = new Uint8Array(codes.length * unit)
  const view = new DataView(bytes.buffer)
  codes.forEach((code, i) => (unit === 2 ? view.setUint16(i * 2, code, little) : view.setUint32(i * 4, code, little)))
  return bytes
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The requirements that are not productions, by section. */
export const REQUIREMENTS: readonly Row[] = [
  {
    id: "2",
    section: "2",
    requirement: "the language overview: collections, structures, scalars, tags, a full example",
    examples: Array.from({ length: 28 }, (_, i) => `2.${i + 1}`),
  },
  {
    id: "3.1",
    section: "3.1",
    requirement: "construction uses only the representation: not key order, comments, tag handles, styles or formats",
    cases: [
      ok("b: 1\na: [x]\n", { a: ["x"], b: 1 }),
      ok("{a: [x], b: 0x1} # c", { a: ["x"], b: 1 }),
      ok("%TAG !e! tag:yaml.org,2002:\n--- {!e!int '1': !!str x}", { "1": "x" }),
      ok("? |-\n  a\n: >-\n  b", { a: "b" }),
    ],
  },
  {
    id: "3.2.1",
    section: "3.2.1",
    requirement: "the representation graph: a node with several incoming edges is one node; cycles exist",
    cases: [ok("- &a [x]\n- *a", [["x"], ["x"]]), ok("- &a {x: 1}\n- *a", [{ x: 1 }, { x: 1 }])],
    checks: [
      () => {
        const [first, second] = parse("- &a [x]\n- *a") as unknown[][]
        if (first !== second) throw new Error("an alias is not the anchored node itself")
        const cycle = parse("&a [*a]") as unknown[]
        if (cycle[0] !== cycle) throw new Error("a recursive alias is not a cycle")
        const self = parse("&m { ? *m : x }", { maps: true }) as Map<unknown, unknown>
        if (self.get(self) !== "x") throw new Error("a mapping is not its own key")
      },
    ],
  },
  {
    id: "3.2.1.1",
    section: "3.2.1.1",
    requirement: "nodes are scalars, sequences and mappings; keys may be any node, a mapping may contain itself",
    cases: [
      okWith(
        maps,
        "? [a, {b: c}]\n: d\n? {e: f}\n: g",
        new Map<unknown, unknown>([
          [["a", new Map([["b", "c"]])], "d"],
          [new Map([["e", "f"]]), "g"],
        ]),
      ),
      okWith(
        maps,
        "1: a\ntrue: b\nnull: c\n1.5: d",
        new Map<unknown, unknown>([
          [1, "a"],
          [true, "b"],
          [null, "c"],
          [1.5, "d"],
        ]),
      ),
    ],
  },
  {
    id: "3.2.1.2",
    section: "3.2.1.2",
    requirement: "a tag is a local tag or a global URI and specifies the node's kind",
    cases: [
      ok("- !local x\n- !<tag:example.com,2000:t> y", ["x", "y"]),
      bad("!!str [a]", "invalid-tagged-value"),
      bad("!!map [a]", "invalid-tagged-value"),
      bad("!!seq {a: b}", "invalid-tagged-value"),
      bad("!!seq a", "invalid-tagged-value"),
      bad("!!int {a: b}", "invalid-tagged-value"),
      bad("!<x> a", "invalid-tag"),
    ],
  },
  {
    id: "3.2.1.3",
    section: "3.2.1.3",
    requirement:
      "mapping keys are unique by node equality: same tag and canonical content, collections recursively, identical nodes equal",
    cases: [
      bad("0o13: a\n0xB: b", "duplicate-key"),
      bad("1: a\n1: b", "duplicate-key"),
      bad("? [a, {b: c}]\n: 1\n? [a, {b: c}]\n: 2", "duplicate-key", maps),
      bad("? {a: 1, b: 2}\n: x\n? {b: 2, a: 1}\n: y", "duplicate-key", maps),
      bad("{&k [a]: 1, *k : 2}", "duplicate-key", maps),
      bad(": a\n: b", "duplicate-key", maps),
      okWith(
        maps,
        "1: a\n'1': b\n? [1]\n: c\n? ['1']\n: d",
        new Map<unknown, unknown>([
          [1, "a"],
          ["1", "b"],
          [[1], "c"],
          [["1"], "d"],
        ]),
      ),
      okWith({ maps: true, duplicateKeys: "last" }, "? [a]\n: 1\n? [a]\n: 2", new Map([[["a"], 2]])),
      okWith({ maps: true, duplicateKeys: "first" }, "{&k [a]: 1, *k : 2}", new Map([[["a"], 1]])),
      // a collection key holding the same node twice, a number, a negative zero
      okWith(maps, "? [&x [a], *x, 1, -0.0]\n: b", new Map([[[["a"], ["a"], 1, -0], "b"]])),
      // keys that contain themselves, or a mapping still being read, are equal only to themselves
      bad("- &a [*a]\n- {*a : x, *a : y}", "duplicate-key", maps),
      bad("&m {? [*m] : 1, ? [*m] : 2}", "duplicate-key", maps),
      okWith({ maps: true, duplicateKeys: "last" }, "- &a x\n- ? [*a]\n  : y", ["x", new Map([[["x"], "y"]])]),
    ],
  },
  {
    id: "3.2.2.1",
    section: "3.2.2.1",
    requirement: "mapping key order is a serialization detail",
    cases: [ok("{b: 1, a: 2}", { a: 2, b: 1 })],
  },
  {
    id: "3.2.2.2",
    section: "3.2.2.2",
    requirement: "an alias refers to the most recent node with its anchor; anchors need not be unique nor be used",
    examples: ["7.1"],
    cases: [ok("- &a x\n- *a\n- &a y\n- *a\n- &b z", ["x", "x", "y", "y", "z"])],
  },
  {
    id: "3.2.3",
    section: "3.2.3",
    requirement: "styles, scalar formats, comments and directives are presentation details",
    cases: [
      ok("- x\n- 'x'\n- \"x\"\n- |-\n  x\n- >-\n  x", ["x", "x", "x", "x", "x"]),
      ok("- 11\n- 0xB\n- 0o13\n- +11", [11, 11, 11, 11]),
      ok("# a\na: # b\n  # c\n  x # d\n# e", { a: "x" }),
      ok("%YAML 1.2\n%TAG ! tag:example.com,2000:\n--- x", "x"),
    ],
  },
  {
    id: "3.3.1",
    section: "3.3.1",
    requirement: "ill-formed streams and unidentified aliases are rejected and reported",
    cases: [bad("a: [b", "unclosed-flow"), bad("- *a\n- &a x", "undefined-alias"), bad("*a", "undefined-alias")],
  },
  {
    id: "3.3.2",
    section: "3.3.2",
    requirement:
      "non-specific tags: `!` resolves by kind to str, seq or map; `?` by content; an alias by its anchored node; an override of resolution (the schema)",
    examples: ["6.28"],
    cases: [
      ok("- ! 12\n- ! [1]\n- ! {a: 1}\n- '12'\n- 12", ["12", [1], { a: 1 }, "12", 12]),
      ok("- &a 12\n- *a", [12, 12]),
      okWith({ schema: "failsafe" }, "- 12\n- true\n- null\n-", ["12", "true", "null", ""]),
    ],
  },
  {
    id: "3.3.3",
    section: "3.3.3",
    requirement:
      "an unrecognized tag gives a partial representation (its content as written, reported); content invalid for its tag is an error",
    cases: [
      warns("a: !foo 12", ["unknown-tag"], { a: "12" }),
      warns("a: !foo [1, 2]", ["unknown-tag"], { a: [1, 2] }),
      warns("a: !!binary aGk=", ["unknown-tag"], { a: "aGk=" }),
      bad("!!int x", "invalid-tagged-value"),
      bad("!!bool 1", "invalid-tagged-value"),
      bad("!!null x", "invalid-tagged-value"),
      bad("!!float x", "invalid-tagged-value"),
      ok("[!!float 1, !!int '0x1F', !!null '', !!bool 'true', !!str 1]", [1, 31, null, true, "1"]),
    ],
  },
  {
    id: "3.3.4",
    section: "3.3.4",
    requirement: "a tag without a native type: the representation is kept (the 1.1 types are not constructed)",
    cases: [
      warns("--- !!set\n? a\n? b", ["unknown-tag"], { a: null, b: null }),
      warns("--- !!omap\n- a: 1\n- b: 2", ["unknown-tag"], [{ a: 1 }, { b: 2 }]),
      warns("t: !!timestamp 2001-12-14", ["unknown-tag"], { t: "2001-12-14" }),
    ],
  },
  {
    id: "4",
    section: "4",
    requirement:
      "production parameters: indentation n, context c (block-in, block-out, flow-in, flow-out, block-key, flow-key), chomping t",
    examples: ["6.1", "6.2", "7.12", "7.21", "8.5", "8.6", "8.15"],
  },
  {
    id: "5.1",
    section: "5.1",
    requirement:
      "a processor accepts every printable character, rejects the others outside quoted scalars, takes every non-C0 character in quoted scalars",
    cases: PRODUCTION_CASES[1]?.concat(PRODUCTION_CASES[2] ?? []) ?? [],
  },
  {
    id: "5.1-output",
    section: "5.1",
    requirement: "on output, only printable characters; the others (and known non-printable ones) escaped",
    cases: [
      {
        write: "a\u0000\u0007\u001b\u007f\u0085\u00a0\u2028\u2029\ufeff\ud800b",
        // JSON's escapes, NBSP as it is (it is printable)
        text: '"a\\u0000\\u0007\\u001b\\u007f\\u0085\u00a0\\u2028\\u2029\\ufeff\\ud800b"\n',
      },
      { write: { "\u0001": "\u0080" } },
    ],
  },
  {
    id: "5.2",
    section: "5.2",
    requirement:
      "UTF-8, UTF-16 and UTF-32 input, either byte order, by the byte order mark or the null bytes around an ASCII first character",
    cases: [
      ok(utf8("a: é😀"), { a: "é😀" }),
      ok(utf8("\ufeffa: é"), { a: "é" }),
      ok(encoded("a: é😀", 2, true, false), { a: "é😀" }),
      ok(encoded("a: é😀", 2, true, true), { a: "é😀" }),
      ok(encoded("a: é😀", 2, false, false), { a: "é😀" }),
      ok(encoded("a: é😀", 2, false, true), { a: "é😀" }),
      ok(encoded("a: é😀", 4, true, false), { a: "é😀" }),
      ok(encoded("a: é😀", 4, true, true), { a: "é😀" }),
      ok(encoded("a: é😀", 4, false, false), { a: "é😀" }),
      ok(encoded("a: é😀", 4, false, true), { a: "é😀" }),
      ok(new Uint8Array()),
      ok(utf8("a"), "a"),
      bad(new Uint8Array([0x61, 0x3a, 0x20, 0xff]), "invalid-encoding"),
      bad(new Uint8Array([0xff, 0xfe, 0x61]), "invalid-encoding"),
      bad(new Uint8Array([0x00, 0x00, 0x00, 0x61, 0x00]), "invalid-encoding"),
      bad(new Uint8Array([0x00, 0x00, 0xfe, 0xff, 0x00, 0x11, 0x00, 0x00]), "invalid-encoding"),
      bad(new Uint8Array([0x61, 0x00, 0x00, 0x00, 0x62]), "invalid-encoding"),
      bad(new Uint8Array([0x61, 0x00, 0x00, 0x00, 0x00, 0xd8, 0x00, 0x00]), "invalid-encoding"),
      ok(encoded("x".repeat(5000), 4, false, false), "x".repeat(5000)),
    ],
  },
  {
    id: "5.2-bom",
    section: "5.2",
    requirement:
      "a byte order mark may start any document (and the stream) and appear in quoted scalars, not inside a document",
    examples: ["5.1", "5.2", "9.1"],
    cases: [
      ok("\ufeff\ufeff# c\na", "a"),
      ok("a\n...\n\ufeffb", "a", "b"),
      ok("a\n\ufeff---\nb", "a", "b"),
      ok("a\n\ufeff# c\n\n---\nb", "a", "b"),
      ok('"\ufeffa"', "\ufeffa"),
      bad("a\n---\n\ufeffb", "invalid-character"),
      bad("- a\n\ufeff\n- b", "invalid-character"),
      bad("[a,\n\ufeff---]", "invalid-character"),
      { write: "\ufeffa", text: '"\\ufeffa"\n' },
    ],
  },
  {
    id: "5.3",
    section: "5.3",
    requirement: "indicators: reserved ones cannot start a plain scalar",
    examples: ["5.3", "5.4", "5.5", "5.6", "5.7", "5.8", "5.9", "5.10"],
  },
  {
    id: "5.4",
    section: "5.4",
    requirement:
      "line breaks are LF, CR and CRLF, normalized to LF in content; NEL, LS and PS are content (YAML 1.2), with a warning in a YAML 1.1 document",
    examples: ["5.11"],
    cases: [
      ok("a: |\r\n  x\r\n  y\r\n", { a: "x\ny\n" }),
      ok('a: "x\r\n\r\n  y"', { a: "x\ny" }),
      ok("a: x\u0085y\u2028z\u2029", { a: "x\u0085y\u2028z\u2029" }),
      warns("%YAML 1.1\n--- a\u2028b", ["yaml-1.1-line-break"], "a\u2028b"),
      warns("%YAML 1.2\n--- a\u2028b", [], "a\u2028b"),
    ],
  },
  {
    id: "5.5",
    section: "5.5",
    requirement: "white space is space and tab",
    examples: ["5.12"],
  },
  {
    id: "5.7",
    section: "5.7",
    requirement: "the escapes of double-quoted scalars; any other escape is an error",
    examples: ["5.13", "5.14"],
  },
  {
    id: "6.1",
    section: "6.1",
    requirement: "indentation is spaces only: a tab never indents a block structure",
    examples: ["6.1", "6.2"],
    cases: [bad("a:\n\tb: c", "tab-indentation"), bad("- a\n\t- b", "tab-indentation"), ok("a:\t b", { a: "b" })],
  },
  {
    id: "6.8",
    section: "6.8",
    requirement: "a reserved directive is ignored with a warning",
    examples: ["6.13"],
    cases: [warns("%FOO bar baz\n--- a", ["reserved-directive"], "a")],
  },
  {
    id: "6.8.1",
    section: "6.8.1",
    requirement:
      "%YAML 1.2, 1.1 and none are accepted; a higher minor version with a warning; a higher major version and a second %YAML are errors",
    examples: ["6.14", "6.15"],
    cases: [
      ok("%YAML 1.2\n--- a", "a"),
      ok("%YAML 1.1\n--- yes", true),
      warns("%YAML 1.3\n--- a", ["newer-version"], "a"),
      bad("%YAML 2.0\n--- a", "unsupported-version"),
      bad("%YAML 1.2\n%YAML 1.2\n--- a", "duplicate-directive"),
      ok("%YAML 1.1\n--- yes\n...\n--- yes", true, "yes"),
    ],
  },
  {
    id: "6.8.2",
    section: "6.8.2",
    requirement: "a second %TAG for a handle is an error; handles belong to their document",
    examples: ["6.16", "6.17", "6.21"],
    cases: [
      bad("%TAG !e! tag:a,1:\n%TAG !e! tag:a,1:\n--- a", "duplicate-directive"),
      bad("%TAG !e! tag:yaml.org,2002:\n--- !e!int 1\n...\n--- !e!int 1", "undefined-tag-handle"),
    ],
  },
  {
    id: "6.8.2.1",
    section: "6.8.2.1",
    requirement:
      "the primary handle `!` and the secondary `!!` have defaults that %TAG overrides; a named handle must be declared",
    examples: ["6.18", "6.19", "6.20", "6.27"],
    cases: [
      ok("%TAG ! tag:yaml.org,2002:\n--- !int 1", 1),
      ok("%TAG !! tag:example.com,2000:\n--- !!int 1", "1"),
      ok("%TAG ! tag:example.com,2000:\n--- [! 1, !x 2]", ["1", "2"]),
      bad("!e!x a", "undefined-tag-handle"),
    ],
  },
  {
    id: "6.8.2.2",
    section: "6.8.2.2",
    requirement: "a tag prefix is local (`!…`) or a global URI prefix",
    examples: ["6.21", "6.22"],
    cases: [bad("%TAG !e! a b\n--- a", "invalid-directive"), bad("%TAG !e! %zz\n--- a", "invalid-directive")],
  },
  {
    id: "6.9",
    section: "6.9",
    requirement: "properties in either order, on any node: scalars, collections, empty nodes and keys",
    examples: ["6.23"],
    cases: [
      ok("- !!str &a x\n- &b !!str y\n- *a\n- *b", ["x", "y", "x", "y"]),
      ok("!!map &m {a: !!seq &s [b]}", { a: ["b"] }),
      ok("- !!str\n- &e\n- *e", ["", null, null]),
      okWith(
        maps,
        "? !!seq &k [a]\n: b\n? x\n: *k",
        new Map<unknown, unknown>([
          [["a"], "b"],
          ["x", ["a"]],
        ]),
      ),
      ok("&k !!str 1: *k", { "1": "1" }),
    ],
  },
  {
    id: "6.9.1",
    section: "6.9.1",
    requirement:
      "a verbatim tag is delivered as written (not resolved, not decoded); a shorthand's suffix is percent-decoded; `!<!>` and non-URI tags are errors",
    examples: ["6.24", "6.25", "6.26", "6.27", "6.28"],
    cases: [
      ok("!<tag:yaml.org,2002:int> '12'", 12),
      ok("!<tag:yaml.org,2002:%69nt> 12", "12"),
      ok("%TAG !e! tag:yaml.org,2002:\n--- !e!%69nt '12'", 12),
      bad("!<!> a", "invalid-tag"),
      bad("!<$:?> a", "invalid-tag"),
      bad("!e! a", "invalid-tag"),
      bad("!!%zz a", "invalid-tag"),
    ],
  },
  {
    id: "6.9.1-delivery",
    section: "6.9.1",
    requirement:
      "tags reach the application: parseDocument gives each node's tag as resolved, a verbatim tag as written",
    checks: [
      () => {
        const document = parseDocument(
          "%TAG !e! tag:example.com,2000:\n---\na: !e!x%21 1\nb: !<!y%21> [c]\nc: !!str d\nd: &k ! e\ne: *k\nf: g\n",
        )
        same(document.data, { a: "1", b: ["c"], c: "d", d: "e", e: "e", f: "g" })
        same(
          ["a", "b", "c", "d", "e", "f", "g"].map((key) => document.tag([key])),
          ["tag:example.com,2000:x!", "!y%21", "tag:yaml.org,2002:str", "!", "!", undefined, undefined],
        )
        same(document.tag(["b", 0]), undefined)
      },
    ],
  },
  {
    id: "6.9.2",
    section: "6.9.2",
    requirement: "an anchor name is any non-blank characters but the flow indicators",
    examples: ["6.29"],
    cases: PRODUCTION_CASES[102] ?? [],
  },
  {
    id: "7.2",
    section: "7.2",
    requirement: "empty nodes: an empty scalar is null (or the empty string with `!` or `!!str`)",
    examples: ["7.2", "7.3"],
    cases: [ok("- \n- !!str\n- !\n- !!null", [null, "", "", null])],
  },
  {
    id: "7.4",
    section: "7.4",
    requirement:
      "implicit keys: one line, at most 1,024 characters; a JSON-like key may be followed by `:` without a space; explicit `?` entries in flow",
    examples: ["7.16", "7.18", "7.20", "7.21", "7.22"],
    cases: [
      ok(`${"a".repeat(1024)}: b`, { ["a".repeat(1024)]: "b" }),
      bad(`${"a".repeat(1025)}: b`, "unexpected-indicator"),
      ok(`[${"a".repeat(1024)}: b]`, [{ ["a".repeat(1024)]: "b" }]),
      ok('{"a":b}', { a: "b" }),
      ok("{? a: b, ? c}", { a: "b", c: null }),
      ok("[? a: b]", [{ a: "b" }]),
    ],
  },
  {
    id: "7.4-flow-in-block",
    section: "7.4",
    requirement:
      "a flow collection's lines are indented past its block; a closing bracket below it is recovered from, with a warning",
    cases: [
      bad("a: [b,\nc]", "bad-indentation"),
      ok("a: [b,\n c]", { a: ["b", "c"] }),
      warns("a: [b,\n  c\n]", ["flow-indentation"], { a: ["b", "c"] }),
    ],
    checks: [
      () => {
        const document = parseDocument("a\n---\nb: {c: d\n}\n")
        same(document.warnings, [])
        same(
          document.errors.map((issue) => issue.code),
          ["extra-document"],
        )
        same(parseDocument("a: [b,\n]", { jsonModel: true }).warnings, [])
      },
    ],
  },
  {
    id: "8.1",
    section: "8.1",
    requirement: "block scalar headers: indentation indicator, chomping indicator, either order, a comment",
    examples: ["8.1", "8.2", "8.3", "8.4", "8.5", "8.6"],
    cases: [ok("- |2-\n   a\n- |-2\n   b\n- >+1 # c\n  x\n", [" a", " b", " x\n"])],
  },
  {
    id: "9.1",
    section: "9.1",
    requirement: "documents are independent: anchors and %TAG handles do not cross a document",
    cases: [bad("&a x\n--- *a", "undefined-alias"), ok("--- &a x\n--- &a y\n...\n--- !!str z", "x", "y", "z")],
  },
  {
    id: "9.2",
    section: "9.2",
    requirement:
      "a stream of zero or more documents: bare, explicit and directives documents, `...`, comment-only and empty documents",
    examples: ["9.2", "9.3", "9.4", "9.5", "9.6"],
    cases: [
      ok("# only a comment\n"),
      ok("---\n---\n...\n", null, null),
      ok("---\n# empty\n...\n--- a", null, "a"),
      okWith({ all: false } as never, "a", "a"),
      bad("a\n--- b", "extra-document", { all: false } as never),
    ],
  },
  {
    id: "10.1",
    section: "10.1",
    requirement: "the failsafe schema: map, seq and str; plain scalars stay strings; its tags only",
    examples: ["10.1", "10.2", "10.3"],
    cases: [
      okWith({ schema: "failsafe" }, "a: [1, true, null, ~, 0x1]\n1: 2", {
        a: ["1", "true", "null", "~", "0x1"],
        "1": "2",
      }),
      { yaml: "!!int 1", options: { schema: "failsafe" }, docs: ["1"], warnings: ["unknown-tag"] },
    ],
  },
  {
    id: "10.2",
    section: "10.2",
    requirement: "the JSON schema: null, bool, int and float by their JSON forms; any other plain scalar is an error",
    examples: ["10.4", "10.5", "10.6", "10.7", "10.8"],
    cases: [
      okWith({ schema: "json" }, '{"a": [null, true, false, 0, -0, 12, -1.5e3, 1.]}', {
        a: [null, true, false, 0, 0, 12, -1500, 1],
      }),
      bad("True", "unresolved-scalar", { schema: "json" }),
      bad("[0x1A]", "unresolved-scalar", { schema: "json" }),
      bad("{a: 1}", "unresolved-scalar", { schema: "json" }),
      bad("[~]", "unresolved-scalar", { schema: "json" }),
      bad('{"a": }', "unresolved-scalar", { schema: "json" }),
      okWith({ schema: "json" }, '["True", !!str x, !!int 1]', ["True", "x", 1]),
      bad("!!int 0x1", "invalid-tagged-value", { schema: "json" }),
    ],
  },
  {
    id: "10.3",
    section: "10.3",
    requirement:
      "the core schema (the default): its regular expressions for null, bool, int (decimal, 0o, 0x) and float (.inf, .nan); anything else a string",
    examples: ["10.9"],
    cases: [
      ok("[null, Null, NULL, ~, nULL]", [null, null, null, null, "nULL"]),
      ok("a:", { a: null }),
      ok("[true, True, TRUE, false, False, FALSE, tRUE, yes, on]", [
        true,
        true,
        true,
        false,
        false,
        false,
        "tRUE",
        "yes",
        "on",
      ]),
      ok("[0, -0, +12, 0o17, 0x1F, 0xff, 0o8, 0x, 0b1, 010, 1_0]", [
        0,
        0,
        12,
        15,
        31,
        255,
        "0o8",
        "0x",
        "0b1",
        10,
        "1_0",
      ]),
      ok("[1.5, .5, 5., -1e3, 1E+2, +.inf, -.Inf, .INF, .nan, .NaN, .NAN, .Nan, inf, 1e, .]", [
        1.5,
        0.5,
        5,
        -1000,
        100,
        Infinity,
        -Infinity,
        Infinity,
        Number.NaN,
        Number.NaN,
        Number.NaN,
        ".Nan",
        "inf",
        "1e",
        ".",
      ]),
      ok("'1': \"true\"", { "1": "true" }),
    ],
  },
  {
    id: "10.2.1.3",
    section: "10.2.1.3",
    requirement: "an integer the native type cannot hold: truncated with a warning",
    cases: [
      warns("a: 12345678901234567890", ["inexact-integer"], { a: 12345678901234567000 }),
      warns("a: 9007199254740993", ["inexact-integer"], { a: 9007199254740992 }),
      warns("a: 0x20000000000001", ["inexact-integer"], { a: 9007199254740992 }),
    ],
  },
  {
    id: "10.4",
    section: "10.4",
    requirement: 'other schemas: YAML 1.1\'s types by `schema: "yaml-1.1"` or a %YAML 1.1 document, merge keys',
    cases: [
      okWith({ schema: "yaml-1.1" }, "[yes, off, 0b101, 010, 1_000, 1:30, ~]", [true, false, 5, 8, 1000, 90, null]),
      okWith({ merge: true }, "- &a {x: 1}\n- {<<: *a, y: 2}", [{ x: 1 }, { x: 1, y: 2 }]),
      okWith({ merge: true, maps: true }, "- &a {x: 1}\n- {<<: *a, y: 2}", [
        new Map([["x", 1]]),
        new Map<unknown, unknown>([
          ["x", 1],
          ["y", 2],
        ]),
      ]),
      okWith({ merge: true, maps: true }, "- &a {x: 1, [k]: 2}\n- &b {x: 3, [k]: 4}\n- {x: 5, <<: [*a, *b]}", [
        new Map<unknown, unknown>([
          ["x", 1],
          [["k"], 2],
        ]),
        new Map<unknown, unknown>([
          ["x", 3],
          [["k"], 4],
        ]),
        new Map<unknown, unknown>([
          ["x", 5],
          [["k"], 2],
        ]),
      ]),
      bad("{<<: 1}", "invalid-merge", { merge: true, maps: true }),
      bad("{<<: [{a: 1}, 2]}", "invalid-merge", { merge: true, maps: true }),
      bad("{<<: 1}", "invalid-merge", { merge: true }),
    ],
  },
  {
    id: "processor-writer",
    section: "3.1.1",
    requirement:
      "dump: the writer's text is a well-formed stream whose data is the value's, keys of every kind in maps",
    cases: [
      { write: { a: [1, "1", true, null, "null", -0, Infinity, Number.NaN, "", "a\nb"] } },
      {
        write: new Map<unknown, unknown>([
          [1, "a"],
          ["1", "b"],
          [null, "c"],
          [true, "d"],
          [["x", new Map([["y", 1]])], "e"],
          [new Map(), []],
          [[], "f"],
        ]),
      },
      {
        write: new Map<unknown, unknown>([
          ["a", undefined],
          ["x".repeat(1001), 1],
          [-0, () => 1],
        ]),
        back: new Map([["x".repeat(1001), 1]]),
      },
      {
        write: new Map<unknown, unknown>([[["a", "b"], ["c"]]]),
        text: "? - a\n  - b\n: - c\n",
      },
    ],
  },
]
