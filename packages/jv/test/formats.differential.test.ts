// Differential test of the string format checkers against ajv-formats 2.1.1 "full" mode (the oracle): every checker
// and every comparison must give the oracle's verdict on edge cases taken from the RFCs, on generated values (random
// strings over each format's characters, concatenated grammar tokens and mutated valid values), on adversarial long
// values and on the values of formatted schemas in the corpus (`FAST_LINT_CORPUS`, when present). The checkers must
// also stay linear on long adversarial values. FAST_LINT_FULL=1 (or FAST_LINT_RUNS) runs more generated values and
// every corpus document.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import fc from "fast-check"
import { describe, expect, it } from "vite-plus/test"
import { STRING_FORMATS } from "../src/formats.ts"
import { expectLinear } from "./timing.ts"

const require = createRequire(import.meta.url)
const FULL = process.env["FAST_LINT_FULL"] === "1"
const RUNS = Number(process.env["FAST_LINT_RUNS"] ?? (FULL ? 30000 : 1500))
const CORPUS =
  process.env["FAST_LINT_CORPUS"] ?? "/Users/damiryusipov/devProjects/jsProjects/github/speclint-poc/corpus/cache"

type Check = (value: string) => boolean
type Compare = (a: string, b: string) => number | undefined
type Definition = RegExp | Check | true | { validate: RegExp | Check; compare?: Compare }
const { fullFormats } = require("ajv-formats/dist/formats") as { fullFormats: Record<string, Definition> }

/** The oracle's verdict, as Ajv computes it (a RegExp is tested, a function called). */
const oracle = (name: string, value: string): boolean => {
  const def = fullFormats[name]
  if (def === undefined || def === true) throw new Error(`no checked format ${name}`)
  const validate = def instanceof RegExp || typeof def === "function" ? def : def.validate
  return validate instanceof RegExp ? validate.test(value) : validate(value)
}

const oracleCompare = (name: string): Compare => {
  const def = fullFormats[name]
  if (typeof def !== "object" || def instanceof RegExp || def.compare === undefined)
    throw new Error(`no compare ${name}`)
  return def.compare
}

const checkerOf = (name: string): Check => {
  const checker = STRING_FORMATS.get(name)
  if (checker === undefined) throw new Error(`no format ${name}`)
  return checker.check
}

/** The values where the checker and the oracle disagree. */
const differences = (name: string, values: Iterable<string>): string[] => {
  const check = checkerOf(name)
  const out: string[] = []
  for (const value of values) if (check(value) !== oracle(name, value)) out.push(value)
  return out
}

// ------------------------------------------------------------------------------------------- inputs per format

/** Characters that test classes: white space, line terminators, Unicode case folding, surrogates, non-ASCII. */
const SPECIAL = [
  "\n",
  "\r",
  " ",
  "\t",
  "\v",
  "\f",
  "\u00a0",
  "\u1680",
  "\u2000",
  "\u2028",
  "\u2029",
  "\u202f",
  "\u3000",
  "\ufeff",
  "\u180e",
  "\u0085",
  "\u017f",
  "\u212a",
  "\u0130",
  "\u00e9",
  "\ud83d",
  "\ude00",
  "\ud83d\ude00",
  "\u0000",
  "\u001f",
  "\u007f",
  "\u0080",
  "\u00a1",
  "\uffff",
  "\u0661",
]

interface Inputs {
  /** Characters the random strings draw from (besides SPECIAL). */
  readonly chars: string
  /** Grammar pieces the concatenations draw from. */
  readonly tokens: readonly string[]
  /** Valid values the mutations start from. */
  readonly seeds: readonly string[]
  /** RFC and quirk edge cases. */
  readonly edges: readonly string[]
}

const URI_EDGES = [
  "",
  "a:",
  "a:b",
  "1a:b",
  "a+.-1:x",
  ".:x",
  "a:/",
  "a://",
  "a:///",
  "a:////",
  "//",
  "///",
  "/",
  "?",
  "#",
  "a:#",
  "a:?",
  "a:b?c?d",
  "a:b#c#d",
  "#a#b",
  "a?b?c",
  "http://u@v@h/",
  "http://h:8a/",
  "http://h:/",
  "a://h:1:2",
  "a://@@",
  "http://[::1]/",
  "http://[v1.x]/",
  "http://[V1F.x]:8/",
  "http://[v.x]/",
  "http://[v1.]/",
  "http://[vg.x]/",
  "http://[v1.%41]/",
  "http://[::1%25eth0]/",
  "http://[]/",
  "a://[::1]x",
  "a://[::1]:x",
  "a://u@[::1]",
  "a://u@[::1]@x",
  "a://u@@[::1]",
  "a://%41@[::1]",
  "a://%4@[::1]",
  "a:/[v1.x]/",
  "/[::1]/a",
  "//[::1]",
  "a:[::1]",
  "[::1]",
  "1a://[::1]",
  "http://[::001.2.3.4]/",
  "http://[::0001.2.3.4]/",
  "http://[::099.2.3.4]/",
  "http://[::1.2.3.256]/",
  "http://[1:2:3:4:5:6:7:8:9]/",
  "http://[1:2:3:4:5:6:7::]/",
  "http://[::1:2:3:4:5:6:7]/",
  "http://[1:2:3:4:5:6:7::8]/",
  "http://[12345::]/",
  "a:%aa",
  "a:%AA",
  "a:%g0",
  "a:%",
  "a:%4",
  "http://h/a b",
  "a:\u00e9",
  "a:\n",
  "a:b\n",
  'http://e.com/"',
  '"q"',
  'a:"b',
  '//"@h',
  '//"@[::1]',
  '//[::1]:"',
  '//u@[::1]:8/"',
  'a:"%41"',
  "a:{",
  "a:[",
  "a:]",
  "a:\u017f",
  "\u017f:b",
  "a:\u212a",
]

const INPUTS: Readonly<Record<string, Inputs>> = {
  date: {
    chars: "0123456789-:T",
    tokens: ["2020", "-", "02", "29", "1900", "2000", "13", "00", "31", "30", "0"],
    seeds: ["2020-02-29", "1900-02-28", "2021-12-31", "0000-01-01"],
    edges: [
      "2020-02-29",
      "2019-02-29",
      "1900-02-29",
      "2000-02-29",
      "0000-02-29",
      "2021-04-31",
      "2021-13-01",
      "2021-00-10",
      "2021-01-00",
      "2021-1-01",
      "20210101",
      "2020-01-01\n",
      " 2020-01-01",
      "\u0662\u0660\u0662\u0660-01-01",
      "",
    ],
  },
  time: {
    chars: "0123456789:.+-zZ",
    tokens: ["23", "59", "60", ":", ".", "5", "Z", "z", "+", "-", "01", "24", "00", "99"],
    seeds: ["23:59:60Z", "12:34:56.789+01:00", "00:00:00-0130", "12:00:00+01"],
    edges: [
      "12:00:00",
      "12:00:00Z",
      "12:00:00z",
      "12:00:00+01",
      "12:00:00+0100",
      "12:00:00+01:00",
      "12:00:00+01:0",
      "12:00:00+1:00",
      "12:00:00+99:99",
      "12:00:00+010",
      "12:00:00.1",
      "12:00:00.",
      "12:00:00.Z",
      "12:00",
      "23:59:60",
      "23:59:60-00:00",
      "22:59:60Z",
      "23:58:60Z",
      "00:00:60Z",
      "24:00:00",
      "99:00:00",
      "12:00:00Z\n",
      "12:00:00 Z",
      "12:00:00+01:00:00",
      "12:00:00Zz",
      "1:00:00",
      "",
    ],
  },
  "date-time": {
    chars: "0123456789:-.+zZtT ",
    tokens: [
      "2020-02-29",
      "T",
      "t",
      " ",
      "\u2028",
      "\u3000",
      "23:59:60",
      "12:00:00",
      ".5",
      "Z",
      "+01:00",
      "-0130",
      "+01",
      "2019-02-29",
    ],
    seeds: ["2020-02-29T23:59:60Z", "2020-01-01 12:00:00.5-08:00", "2020-01-01t00:00:00z"],
    edges: [
      "2020-01-01T12:00:00Z",
      "2020-01-01t12:00:00z",
      "2020-01-01 12:00:00Z",
      "2020-01-01\u00a012:00:00Z",
      "2020-01-01\ufeff12:00:00Z",
      "2020-01-01\n12:00:00Z",
      "2020-01-01\u180e12:00:00Z",
      "2020-01-01\u2028 12:00:00Z",
      "2020-01-01TT12:00:00Z",
      "2020-01-01T12:00:00",
      "2020-01-01T12:00:00ZT",
      "2020-02-30T00:00:00Z",
      "2020-01-01T25:00:00Z",
      "2020-01-01",
      "T10:00:00Z",
      "",
    ],
  },
  duration: {
    chars: "PYMDTHSW0123456789.",
    tokens: ["P", "T", "1Y", "2M", "3D", "4H", "5M", "6S", "1W", "0", "12"],
    seeds: ["P1Y2M3DT4H5M6S", "P1W", "PT1M", "P3D", "P1YT1S"],
    edges: [
      "P",
      "PT",
      "P1Y",
      "P1W",
      "P1Y1W",
      "P1Y2W",
      "PW",
      "P0W",
      "PT1H",
      "P1DT",
      "P1DT1H",
      "PT1.5S",
      "P1.5Y",
      "PT1S1M",
      "P1M1Y",
      "P1D1D",
      "p1y",
      "P1y",
      "P01Y",
      "PT1HT1M",
      "P1Y\n",
      "P\u0663Y",
      "",
    ],
  },
  uri: {
    chars: "ab1:/?#[]@%.-_~!$&'()*+,;=\"vVfF{}<>\\^`|",
    tokens: [
      "http:",
      "a:",
      "//",
      "/",
      "[",
      "]",
      "::",
      ":",
      "1",
      "ffff",
      "1.2.3.4",
      "01.2.3.4",
      "v1.",
      "x",
      "@",
      "u",
      "%41",
      "%",
      "?",
      "#",
      '"',
      "80",
      "256",
      "001",
    ],
    seeds: [
      "http://u:p@[::1]:80/a/b?q=1#f",
      "urn:isbn:0451450523",
      "a://[v1.x]/",
      "http://[1:2:3:4:5:6:1.2.3.4]/",
      "mailto:a@b.c",
      "file:///x/y",
      "http://ex.com/%20",
    ],
    edges: URI_EDGES,
  },
  "uri-reference": {
    chars: "ab1:/?#[]@%.-_~!$&'()*+,;=\"vVfF{}<>\\^`|",
    tokens: [
      "http:",
      "a:",
      "//",
      "/",
      "[",
      "]",
      "::",
      ":",
      "1",
      "ffff",
      "1.2.3.4",
      "v1.",
      "x",
      "@",
      "%41",
      "?",
      "#",
      '"',
      "1a:",
      ".",
    ],
    seeds: ["//[::1]/a?b#c", "../a/b?c", "#f", "a:b", "http://u@[v1f.a:b]:8/x", '/p"q'],
    edges: URI_EDGES,
  },
  "uri-template": {
    chars: "{}ab1_%+#./;?&=,!@|:*$-\"'<>\\^` F0",
    tokens: [
      "{",
      "}",
      "a",
      ",",
      ":",
      "*",
      "1",
      "9999",
      "10000",
      "0",
      "+",
      "#",
      "%41",
      "%",
      "/",
      "x",
      " ",
      "\u00e9",
      "\ud83d",
    ],
    seeds: ["http://ex.com/{id}/{+path}{?q,r*}", "{a:30}", "{%41b}", "/x/{#f}"],
    edges: [
      "",
      "abc",
      "a b",
      'a"b',
      "a'b",
      "a<b",
      "a>b",
      "a%b",
      "a%41",
      "a\\b",
      "a^b",
      "a`b",
      "a{b",
      "a|b",
      "a}b",
      "\u0000",
      "\u001f",
      "\u007f",
      "\u00e9",
      "\ud83d\ude00",
      "{a}",
      "{}",
      "{+a}",
      "{#a}",
      "{.a}",
      "{/a}",
      "{;a}",
      "{?a}",
      "{&a}",
      "{=a}",
      "{,a}",
      "{!a}",
      "{@a}",
      "{|a}",
      "{$a}",
      "{a,b}",
      "{a.b}",
      "{a_b}",
      "{A}",
      "{%41}",
      "{%4}",
      "{a:1}",
      "{a:0}",
      "{a:9999}",
      "{a:10000}",
      "{a:01}",
      "{a*}",
      "{a*,b:2}",
      "{a:2*}",
      "{a,}",
      "{,}",
      "{a-b}",
      "{a}{b}",
      "{{a}}",
      "{a",
      "a}",
      "{a b}",
      "{\u017f}",
      "{\u212a}",
      "[",
      "]",
      "#",
      "?",
      "/",
      "{+}",
      "%",
      "%4",
    ],
  },
  url: {
    chars: "httpsfHTP:/@.-a1x09co:?# ",
    tokens: [
      "http://",
      "https://",
      "ftp://",
      "a",
      ".",
      "co",
      "-",
      "@",
      ":",
      "80",
      "/",
      "1",
      "10",
      "127",
      "169",
      "254",
      "192",
      "168",
      "172",
      "16",
      "31",
      "223",
      "224",
      "255",
      "0",
      "01",
      "\u00e9",
      "\u3000",
      " ",
      "\ud83d\ude00",
      "\ud800",
      "?",
      "#",
    ],
    seeds: [
      "http://ex.com",
      "https://u:p@a.b-c.de:8080/p?q#f",
      "ftp://1.2.3.4/x",
      "http://\u00e9\u00e9.\u00e9\u00e9",
      "http://a.co:12",
    ],
    edges: [
      "http://a.co",
      "HTTP://a.co",
      "ftps://a.co",
      "http\u017f://a.co",
      "\u017ftp://a.co",
      "http://a",
      "http://localhost",
      "http://a.b",
      "http://a.b1",
      "http://a.xn--p1ai",
      "http://a.co.",
      "http://a..co",
      "http://-a.co",
      "http://a-.co",
      "http://a--b.co",
      "http://a_b.co",
      "http://a.co:1",
      "http://a.co:12",
      "http://a.co:12345",
      "http://a.co:123456",
      "http://a.co:",
      "http://a.co?x",
      "http://a.co#x",
      "http://a.co/?#",
      "http://a.co/ x",
      "http://u@a.co",
      "http://:p@a.co",
      "http://@a.co",
      "http://u@@a.co",
      "http://u v@a.co",
      "http://1.2.3.4",
      "http://0.1.2.3",
      "http://1.2.3.0",
      "http://1.2.3.255",
      "http://1.2.3.254",
      "http://223.1.1.1",
      "http://224.1.1.1",
      "http://10.1.1.1",
      "http://100.1.1.1",
      "http://127.0.0.1",
      "http://169.254.0.1",
      "http://192.168.0.1",
      "http://172.15.0.1",
      "http://172.16.0.1",
      "http://172.31.0.1",
      "http://172.32.0.1",
      "http://1.00.3.4",
      "http://1.01.3.4",
      "http://1.001.3.4",
      "http://1.099.3.4",
      "http://01.2.3.4",
      "http://1.2.3.01",
      "http://10.1.1.1.com",
      "http://u@10.1.1.1",
      "http://10.1.1.1@a.co",
      "http://\u00e9.co",
      "http://a.\u00e9",
      "http://\ud83d\ude00.co",
      "http://\ud83d.co",
      "http://\u00a0.co",
      "http://\u3000x.com",
      "http://a.co/\n",
      "http://[::1]",
      "http://\u017f.co",
      "",
    ],
  },
  email: {
    chars: "ab1.@-_+!#$%&'*/=?^`{|}~\"()[]",
    tokens: ["a", ".", "@", "b", "-", "co", "+", "1", "_", '"'],
    seeds: ["a.b@c.de", "joe+x@ex-ample.co", "!#$@a.b"],
    edges: [
      "a@b.co",
      "a@b",
      "a@b.c1",
      "a@1.2",
      "A@B.CO",
      ".a@b.c",
      "a.@b.c",
      "a..b@c.d",
      "a@.b.c",
      "a@b..c",
      "a@b.c.",
      "a@-b.c",
      "a@b-.c",
      "a@b--c.d",
      "a@b_c.d",
      "!#$%&'*+/=?^_`{|}~-@a.b",
      'a"b@c.d',
      "a@b@c.d",
      "@b.c",
      "a@",
      "\u017f@b.c",
      "a@\u212a.c",
      "a b@c.d",
      "a@[1.2.3.4]",
      `a@${"x".repeat(64)}.co`,
      "",
    ],
  },
  hostname: {
    chars: "ab1.-_A",
    tokens: ["a", ".", "-", "1", "ab", "xn--", "_"],
    seeds: ["ex.com", "a-b.c-d.e.", "xn--bcher-kva.ch", "1.2.3.4"],
    edges: [
      "a",
      "a.",
      "a..",
      ".",
      ".a",
      "a-",
      "-a",
      "a--b",
      "a_b",
      "\u017f",
      "\u212a",
      "a\n",
      "x".repeat(63),
      "x".repeat(64),
      `${"x".repeat(63)}.a`,
      `${"a.".repeat(126)}a`,
      `${"a.".repeat(126)}ab`,
      `${"a.".repeat(126)}a.`,
      "a.".repeat(127),
      `${"a.".repeat(125)}ab.`,
      `${"a.".repeat(126)}ab.`,
      "",
    ],
  },
  ipv4: {
    chars: "0123456789.",
    tokens: ["1", ".", "255", "256", "01", "001", "0", "99", "199", "249"],
    seeds: ["127.0.0.1", "255.255.255.255", "01.0.0.0"],
    edges: [
      "0.0.0.0",
      "256.1.1.1",
      "01.1.1.1",
      "001.1.1.1",
      "0001.1.1.1",
      "1.1.1",
      "1.1.1.1.",
      "1..1.1",
      "1.1.1.1\n",
      "\u0661.1.1.1",
      "",
    ],
  },
  ipv6: {
    chars: "0123456789abcdefABCDEFg:.%",
    tokens: ["1", "ffff", "12345", "::", ":", ".", "1.2.3.4", "01", "001", "256", "0", "g", "%"],
    seeds: ["::", "1:2:3:4:5:6:7:8", "::ffff:1.2.3.4", "1::", "fe80::1:2", "1:2:3:4:5:6:1.2.3.4", "1:2::3:4"],
    edges: [
      "::",
      "::1",
      "1::",
      ":::",
      "1:::2",
      "a::b::c",
      "fe80::1%eth0",
      "::01.2.3.4",
      "::256.1.1.1",
      "1:2:3:4:5:6:7::",
      "1::2:3:4:5:6:7",
      "::1:2:3:4:5:6:7:8",
      "1:2:3:4:5:6:7:8:9",
      ":1:2:3:4:5:6:7",
      "1:2:3:4:5:6:7:",
      "::1.2.3.4.5",
      "1:2:3:4:5:6:7:1.2.3.4",
      "1:2:3:4:5::1.2.3.4",
      "1.2.3.4",
      "[::1]",
      "00000::",
      "0000::",
      "::1\n",
      ":",
      "",
    ],
  },
  regex: {
    chars: "a\\Z(){}[]*+?|.^$zk<>u\n",
    tokens: ["a", "\\", "Z", "(", ")", "[", "]", "{", "}", "\n", "*", "?"],
    seeds: ["^a\\Z$", "(a)\\1", "a\\\\Z", "[a-z]{2,3}"],
    edges: [
      "",
      "a",
      "(",
      "\\Z",
      "a\\Z",
      "a\\\\Z",
      "a\\\\\\Z",
      "\n\\Z",
      "\\\\Z",
      "{",
      "a{2,1}",
      "\\p{L}",
      "\\u{1}",
      "(?<a>x)\\k<a>",
      "\\k<a>",
      "[",
      "]",
      "\\",
      "a\\",
      "x\\z",
      "(?i)a",
      "a**",
    ],
  },
  uuid: {
    chars: "0123456789abcdefABCDEFg-urnUID:",
    tokens: ["urn:uuid:", "URN:", "123e4567", "-", "e89b", "426614174000", "g", "0"],
    seeds: ["123e4567-e89b-12d3-a456-426614174000", "urn:uuid:123e4567-e89b-12d3-a456-426614174000"],
    edges: [
      "URN:UUID:123e4567-e89b-12d3-a456-426614174000",
      "123e4567e89b12d3a456426614174000",
      "{123e4567-e89b-12d3-a456-426614174000}",
      "urn:uuid:",
      "123e4567-e89b-12d3-a456-426614174000\n",
      "\u0130rn:uuid:123e4567-e89b-12d3-a456-426614174000",
      "",
    ],
  },
  "json-pointer": {
    chars: "a/~01#%",
    tokens: ["/", "~", "0", "1", "2", "a", "#"],
    seeds: ["/a~0b/~1", "", "/"],
    edges: ["", "/", "//", "a", "/~", "/~0", "/~1", "/~2", "/~01", "/a~", "/\n", "/\ud800", "#"],
  },
  "json-pointer-uri-fragment": {
    chars: "a/~01#%2Fz_-.!$&'()*+,;:=@\"[ ",
    tokens: ["#", "/", "~", "0", "1", "%41", "%", "a", " ", "\u00e9"],
    seeds: ["#/a~0/%20", "#"],
    edges: [
      "#",
      "",
      "#/",
      "#a",
      "#/~2",
      "#/~",
      "#/%4",
      "#/%",
      "#/%g1",
      "#/a b",
      "#/!$&'()*+,;:=@",
      '#/"',
      "#/?",
      "#/#",
      "#/[",
      "#/\u017f",
    ],
  },
  "relative-json-pointer": {
    chars: "0123456789/#~a",
    tokens: ["0", "1", "01", "#", "/", "~0", "~2", "a"],
    seeds: ["0#", "12/a~1", "0"],
    edges: ["0", "01", "0#", "0/", "#", "", "0##", "0#/a", "-1", "9999999999999999999/a", "0\n"],
  },
  byte: {
    chars: "AZaz09+/=-_\n\r!",
    tokens: ["YWJj", "YQ==", "YWI=", "=", "\n", "\r", "\u2028", "\u2029", "!", "A", "-"],
    seeds: ["YWJjZA==", "YWI=", "!!\nYQ==", "YQ==\r\n!"],
    edges: [
      "",
      "YQ==",
      "YQ=",
      "Y===",
      "====",
      "YQ==YQ==",
      "!!!",
      "!!!\n",
      "\n!!!",
      "!!!\r\n",
      "!!!\u2028",
      "a\u2028!!",
      "YW Jj",
      "-_-_",
    ],
  },
}

// ---------------------------------------------------------------------------------------------- arbitraries

const valueArbitrary = (inputs: Inputs): fc.Arbitrary<string> => {
  const char = fc.oneof(
    { weight: 9, arbitrary: fc.constantFrom(...inputs.chars.split("")) },
    { weight: 1, arbitrary: fc.constantFrom(...SPECIAL) },
  )
  const random = fc.string({ unit: char, maxLength: 24 })
  const tokens = fc.array(fc.constantFrom(...inputs.tokens), { maxLength: 16 }).map((parts) => parts.join(""))
  const edit = fc.tuple(fc.nat(), char, fc.integer({ min: 0, max: 2 }))
  const mutated = fc
    .tuple(fc.constantFrom(...inputs.seeds), tokens, fc.boolean(), fc.array(edit, { minLength: 1, maxLength: 3 }))
    .map(([seed, extra, append, edits]) =>
      edits.reduce(
        (s, [at, c, op]) => {
          const i = at % (s.length + 1)
          return op === 0
            ? s.slice(0, i) + c + s.slice(i)
            : op === 1
              ? s.slice(0, i) + s.slice(i + 1)
              : s.slice(0, i) + c + s.slice(i + 1)
        },
        append ? seed + extra : seed,
      ),
    )
  return fc.oneof(random, tokens, mutated)
}

// ------------------------------------------------------------------------------------------------ the tests

const NAMES = [...STRING_FORMATS.keys()]

describe("format checkers against ajv-formats", () => {
  it("cover every string format", () => {
    expect(Object.keys(INPUTS).toSorted()).toEqual(NAMES.toSorted())
  })

  it.each(NAMES)("%s: edge cases", (name) => {
    const inputs = INPUTS[name] as Inputs
    const values = [...inputs.edges, ...inputs.seeds, ...SPECIAL, ...SPECIAL.map((c) => inputs.seeds[0] + c)]
    expect(differences(name, values)).toEqual([])
  })

  it.each(NAMES)("%s: generated values", (name) => {
    const check = checkerOf(name)
    fc.assert(
      fc.property(valueArbitrary(INPUTS[name] as Inputs), (value) => check(value) === oracle(name, value)),
      { numRuns: RUNS, seed: 20261214 },
    )
  })

  it.each(["date", "time", "date-time"])("%s: comparisons", (name) => {
    const compare = STRING_FORMATS.get(name)?.compare as Compare
    const reference = oracleCompare(name)
    const value = valueArbitrary(INPUTS[name] as Inputs)
    fc.assert(
      fc.property(value, value, (a, b) => compare(a, b) === reference(a, b)),
      { numRuns: RUNS, seed: 20261214 },
    )
  })
})

// ----------------------------------------------------------------------------------------- adversarial values

/** Long values per format: repetitions of a valid piece that end in a near miss (or stay valid). */
const ADVERSARIAL: Readonly<Record<string, readonly ((n: number) => string)[]>> = {
  date: [(n) => "2020-01-01".repeat(n)],
  time: [(n) => `12:00:00.${"1".repeat(n)}Z`, (n) => `12:00:00.${"1".repeat(n)}x`],
  "date-time": [(n) => `2020-01-01T12:00:00.${"5".repeat(n)}Z`, (n) => `2020-01-01T12:00:00.${"5".repeat(n)}`],
  duration: [(n) => `P${"1".repeat(n)}Y`, (n) => `P${"1".repeat(n)}`, (n) => `PT${"1".repeat(n)}`],
  uri: [
    (n) => `http://ex.com/${"a/".repeat(n)}`,
    (n) => `http://ex.com/${"%41".repeat(n)}%`,
    (n) => `a://${"u".repeat(n)}@[${"1:".repeat(n)}]`,
    (n) => `a:${"/".repeat(n)}[`,
    (n) => `a://[${"v1.".repeat(n)}]`,
  ],
  "uri-reference": [
    (n) => `${"a/".repeat(n)}#${"?".repeat(n)}#`,
    (n) => `//${"@".repeat(n)}[::1]`,
    (n) => `${"/".repeat(n)}[`,
  ],
  "uri-template": [(n) => `{${"a,".repeat(n)}`, (n) => `${"{a}".repeat(n)}{`, (n) => `{a:${"1".repeat(n)}}`],
  url: [
    (n) => `http://${"a@".repeat(n)}`,
    (n) => `http://${"@".repeat(n)}a.co x`,
    (n) => `http://${"a.".repeat(n)}c`,
    (n) => `http://${"a-".repeat(n)}`,
    (n) => `http://a.co/${"@a.co/".repeat(n)} `,
    (n) => `http://${"u:".repeat(n)}@a.co`,
    (n) => `http://${"1.".repeat(n)}1`,
  ],
  email: [
    (n) => `${"a.".repeat(n)}@`,
    (n) => `a@${"b.".repeat(n)}`,
    (n) => `a@${"b-".repeat(n)}`,
    (n) => `a@${"b".repeat(n)}!`,
    (n) => `${"a".repeat(n)}@b.c!`,
    (n) => `a@${"b--".repeat(n)}.c!`,
    (n) => `a@${"b.c-".repeat(n)}`,
  ],
  hostname: [(n) => `${"a.".repeat(n)}-`, (n) => "a".repeat(n)],
  ipv4: [(n) => "1.".repeat(n), (n) => "1".repeat(n)],
  ipv6: [(n) => "1:".repeat(n), (n) => `::${"1:".repeat(n)}`, (n) => "1::".repeat(n)],
  regex: [(n) => `${"a".repeat(n)}[`, (n) => `${"\\\\".repeat(n)}Z`],
  uuid: [(n) => "0".repeat(n)],
  "json-pointer": [(n) => `/${"~0".repeat(n)}~`],
  "json-pointer-uri-fragment": [(n) => `#/${"%41".repeat(n)}%`, (n) => `#/${"~1".repeat(n)}~`],
  "relative-json-pointer": [(n) => `${"1".repeat(n)}/~`, (n) => `${"1".repeat(n)}#`],
  byte: [(n) => `${"YWJj".repeat(n)}=`, (n) => "!\n".repeat(n), (n) => `${"YWJj\r".repeat(n)}!`],
}

describe("format checkers on adversarial values", () => {
  it("cover every string format", () => {
    expect(Object.keys(ADVERSARIAL).toSorted()).toEqual(NAMES.toSorted())
  })

  it.each(NAMES)("%s: agree with ajv-formats on long values", (name) => {
    const values = (ADVERSARIAL[name] ?? []).flatMap((make) => [make(1), make(2), make(7), make(300)])
    expect(differences(name, values)).toEqual([])
  })

  it.each(NAMES)("%s: stay linear", (name) => {
    const check = checkerOf(name)
    for (const make of ADVERSARIAL[name] ?? [])
      expectLinear(
        `${name} ${JSON.stringify(make(2))}`,
        (size) => {
          const value = make(size)
          return () => {
            for (let i = 0; i < 20; i++) check(value)
          }
        },
        5000,
      )
  })
})

// ------------------------------------------------------------------------------------------------ the corpus

/** The string values (`example`, `default`, `enum`, `const`, `examples`) of every schema object that has a `format`. */
const formattedValues = (node: unknown, out: Set<string>): void => {
  if (Array.isArray(node)) {
    for (const item of node) formattedValues(item, out)
    return
  }
  if (typeof node !== "object" || node === null) return
  const record = node as Record<string, unknown>
  if (typeof record["format"] === "string")
    for (const key of ["example", "default", "enum", "const", "examples"]) {
      const value = record[key]
      for (const item of Array.isArray(value) ? value : [value]) if (typeof item === "string") out.add(item)
    }
  for (const value of Object.values(record)) formattedValues(value, out)
}

const corpusValues = (): string[] => {
  if (!existsSync(CORPUS)) return []
  const { parse } = require("@stoplight/yaml") as { parse: (text: string) => unknown }
  const files = readdirSync(CORPUS)
    .filter((file) => /\.(json|ya?ml)$/.test(file))
    .toSorted()
  const out = new Set<string>()
  for (const file of FULL ? files : files.slice(0, 12)) {
    const text = readFileSync(join(CORPUS, file), "utf8")
    formattedValues(file.endsWith(".json") ? JSON.parse(text) : parse(text), out)
  }
  return [...out].toSorted()
}

describe("format checkers on the corpus", () => {
  const values = corpusValues()
  it.skipIf(values.length === 0).each(NAMES)("%s: agree with ajv-formats on every formatted value", (name) => {
    expect(differences(name, values)).toEqual([])
  })
})
