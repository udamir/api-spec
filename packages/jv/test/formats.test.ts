import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import type { FormatChecker } from "../src/formats.ts"
import {
  compareDate,
  compareDateTime,
  compareTime,
  date,
  FORMAT_NAMES,
  FormatLimit,
  limitFails,
  LIMIT_OPS,
  NUMBER_FORMATS,
  STRING_FORMATS,
  time,
  UNCHECKED_FORMATS,
} from "../src/formats.ts"

const require = createRequire(import.meta.url)

type Compare = (a: string | undefined, b: string | undefined) => number | undefined
type Check = (value: never) => boolean
type Definition = RegExp | Check | true | { validate: RegExp | Check; compare?: Compare; type?: string }
const { fullFormats, formatNames } = require("ajv-formats/dist/formats") as {
  fullFormats: Record<string, Definition>
  formatNames: string[]
}

const definition = (name: string): Definition => {
  const found = fullFormats[name]
  if (found === undefined) throw new Error(`no format ${name}`)
  return found
}

/** ajv-formats' check of a format, as Ajv runs it (a RegExp is tested, a function is called). */
const referenceCheck = (name: string, value: string | number): boolean => {
  const def = definition(name)
  if (def === true) return true
  const validate = def instanceof RegExp || typeof def === "function" ? def : def.validate
  return validate instanceof RegExp ? validate.test(String(value)) : (validate as (v: unknown) => boolean)(value)
}

const referenceCompare = (name: string): Compare => {
  const def = definition(name)
  if (def === true || def instanceof RegExp || typeof def === "function" || def.compare === undefined)
    throw new Error(`${name} has no compare`)
  return def.compare
}

const AjvBase = (
  require("ajv") as {
    default: new (options: object) => { compile: (schema: unknown) => (value: unknown) => boolean }
  }
).default
const addFormats = require("ajv-formats") as (ajv: unknown, options?: object) => void
const ajv = new AjvBase({ strict: false, logger: false })
addFormats(ajv, { mode: "full", keywords: true })

const STRINGS: readonly string[] = [
  "",
  " ",
  "abc",
  "a b",
  // date
  "2020-02-29",
  "2019-02-29",
  "1900-02-29",
  "2000-02-29",
  "2021-04-31",
  "2021-04-30",
  "2021-01-31",
  "2021-12-31",
  "2021-13-01",
  "2021-99-01",
  "2021-00-10",
  "2021-01-00",
  "2021-1-01",
  "20210101",
  "abcd-ef-gh",
  // time
  "23:59:60",
  "23:59:60Z",
  "22:59:60Z",
  "23:58:60Z",
  "24:00:00",
  "12:60:00",
  "12:00:60",
  "12:00:00",
  "12:00:00Z",
  "12:00:00z",
  "12:00:00+01:00",
  "12:00:00-0130",
  "12:00:00+01",
  "12:00:00.123Z",
  "12:00:00.Z",
  "12:00:00+1",
  "1:00:00",
  // date-time
  "2020-01-01T12:00:00Z",
  "2020-01-01t12:00:00z",
  "2020-01-01 12:00:00+01:00",
  "2020-01-01T12:00:00",
  "2020-01-01T12:00:00ZT",
  "2020-02-30T00:00:00Z",
  "2020-01-01T23:59:60Z",
  "2020-01-01\t12:00:00Z",
  "2020-01-01T25:00:00Z",
  "2020-01-01T12:00:00.5-08:00",
  // duration
  "P1Y2M3DT4H5M6S",
  "P",
  "PT",
  "P1W",
  "P1Y1W",
  "PT1H",
  "P1D",
  "PT1.5S",
  "P1DT",
  // uri, uri-reference, url
  "http://example.com/a?b#c",
  "urn:isbn:0451450523",
  "mailto:a@b.c",
  "//example.com",
  "/path",
  "a:b",
  "http://[::1]:80/",
  "http://[v1.fe]/",
  "http://[1:2:3:4:5:6:1.2.3.4]/",
  "http://ex ample.com",
  "http://example.com/%zz",
  "http://example.com/%20",
  "ftp://user:pass@host:21/x",
  "1http://x",
  "http://1.2.3.4/",
  'http://example.com/"',
  '"quoted"',
  "#frag",
  "../a",
  "?query",
  "https://www.example.com/foo/?bar=baz&inga=42&quux",
  "http://10.1.1.1",
  "http://127.0.0.1",
  "http://169.254.1.1",
  "http://192.168.1.1",
  "http://172.16.0.1",
  "http://172.32.0.1",
  "http://223.255.255.254",
  "http://224.0.0.1",
  "http://1.1.1.255",
  "http://localhost",
  "http://a.b-c.de",
  "ftp://x.co:21/",
  "http://userid:password@example.com:8080/",
  "http://✪df.ws/123",
  "http://例子.测试",
  "http://.www.foo.bar/",
  "http://-error-.invalid/",
  "http://www.foo.bar./",
  "file:///x",
  "http://example.com:1/",
  "http://3628126748",
  // uri-template
  "http://example.com/{id}",
  "/{+path}/{x,y}",
  "{a:3}",
  "{a*}",
  "{",
  "{a:0}",
  "{a:10000}",
  "%2F",
  "{%2F}",
  "{a.b}",
  "a<b",
  // email
  "a@b.co",
  "a.b@c.d",
  ".a@b.c",
  "a..b@c.d",
  "a@b",
  "a@-b.c",
  "a@b-.c",
  "joe+tag@example.com",
  "a@b..c",
  "A@B.CO",
  "a b@c.d",
  // hostname
  "example.com",
  "a",
  "a-",
  "-a",
  "a.b.",
  "a..b",
  "x".repeat(63),
  "x".repeat(64),
  `${"a.".repeat(126)}a`,
  `${"a.".repeat(126)}ab`,
  `${"a.".repeat(126)}a.`,
  "under_score.com",
  "xn--bcher-kva.ch",
  // ipv4
  "127.0.0.1",
  "255.255.255.255",
  "256.0.0.1",
  "1.2.3",
  "01.02.03.004",
  "1.2.3.4.5",
  "0.0.0.0",
  "1.2.3.04",
  // ipv6
  "::",
  "::1",
  "1::",
  "1:2:3:4:5:6:7:8",
  "1:2:3:4:5:6:7::",
  "1::8",
  "1:2:3:4:5:6:7:8:9",
  "::ffff:192.168.1.1",
  "fe80::1%eth0",
  "1:2:3:4:5:6:1.2.3.4",
  "::1.2.3.256",
  "12345::",
  "1:::2",
  "FFFF::",
  "1:2:3:4:5::1.2.3.4",
  "1:2::3:4:5:1.2.3.4",
  "a::b::c",
  // regex
  "^a$",
  "(",
  "[a-",
  "a\\Z",
  "\\Z",
  "a\\\\Z",
  "(?<n>a)",
  "\\p{L}",
  "a{2,1}",
  "*",
  "[\\d-z]",
  // uuid
  "123e4567-e89b-12d3-a456-426614174000",
  "urn:uuid:123e4567-e89b-12d3-a456-426614174000",
  "123E4567-E89B-12D3-A456-426614174000",
  "123e4567e89b12d3a456426614174000",
  "123e4567-e89b-12d3-a456-42661417400g",
  // json pointers
  "/",
  "/a~0b",
  "/a~2",
  "/a/~1",
  "#",
  "#/a",
  "#/a%20b",
  "#/a b",
  "#/~0",
  "#/%zz",
  "0",
  "1/a",
  "0#",
  "01",
  "-1",
  "1#/a",
  "2/~01",
  // byte
  "YQ==",
  "YWI=",
  "YWJj",
  "YQ=",
  "Y",
  "YWJjZA==",
  "YW Jj",
  "YWJj\nYWJj",
  "!!!!\nYWJj",
  "YWJj\n!!!",
]

const NUMBERS: readonly number[] = [
  0,
  -0,
  1,
  -1,
  1.5,
  -2.5,
  2 ** 31 - 1,
  2 ** 31,
  -(2 ** 31),
  -(2 ** 31) - 1,
  2 ** 53,
  2 ** 53 + 2,
  Number.MAX_SAFE_INTEGER,
  Number.MAX_VALUE,
  Number.MIN_VALUE,
  Number.EPSILON,
  1e300,
  -1e300,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.NEGATIVE_INFINITY,
]

const checkerOf = (name: string): FormatChecker => {
  const checker = STRING_FORMATS.get(name)
  if (checker === undefined) throw new Error(`no string format ${name}`)
  return checker
}

describe("format names", () => {
  it("are ajv-formats' names, in its order, split by JSON type", () => {
    expect(FORMAT_NAMES).toEqual(formatNames)
    expect([...UNCHECKED_FORMATS]).toEqual(formatNames.filter((name) => fullFormats[name] === true))
    const numbers = formatNames.filter((name) => {
      const def = definition(name)
      return typeof def === "object" && !(def instanceof RegExp) && def.type === "number"
    })
    expect([...NUMBER_FORMATS.keys()]).toEqual(numbers)
    expect([...STRING_FORMATS.keys()]).toEqual(
      formatNames.filter((name) => !numbers.includes(name) && !UNCHECKED_FORMATS.has(name)),
    )
    for (const [name, checker] of [...STRING_FORMATS, ...NUMBER_FORMATS]) expect(checker.name).toBe(name)
  })
})

describe("string formats", () => {
  it("agree with ajv-formats on every sample", () => {
    for (const [name, checker] of STRING_FORMATS)
      for (const value of STRINGS)
        expect([name, value, checker.check(value)]).toEqual([name, value, referenceCheck(name, value)])
  })

  it("check dates with leap years and month lengths", () => {
    const valid = ["2020-02-29", "2000-02-29", "2021-04-30", "2021-12-31", "0000-01-01"]
    const invalid = ["2019-02-29", "1900-02-29", "2021-04-31", "2021-13-01", "2021-00-10", "2021-01-00", "2021-1-01"]
    expect(valid.map(date)).toEqual(valid.map(() => true))
    expect(invalid.map(date)).toEqual(invalid.map(() => false))
  })

  it("check times with a leap second and an optional time zone", () => {
    expect(time("23:59:60", false)).toBe(true)
    expect(time("23:59:60Z", true)).toBe(true)
    expect(time("22:59:60Z", true)).toBe(false)
    expect(time("24:00:00", false)).toBe(false)
    expect(time("12:00:00.5+01:00", true)).toBe(true)
    expect(time("12:00", false)).toBe(false)
    // ajv-formats 2.1.1 compares the missing time zone group (undefined) with "": a date-time needs none
    expect(time("12:00:00", true)).toBe(true)
    expect(checkerOf("date-time").check("2020-01-01T12:00:00")).toBe(true)
    expect(checkerOf("date-time").check("2020-01-01T12:00:00Z extra")).toBe(false)
  })

  it("check regular expressions without the \\Z anchor", () => {
    const regex = checkerOf("regex")
    expect(regex.check("^a+$")).toBe(true)
    expect(regex.check("a\\Z")).toBe(false)
    expect(regex.check("a\\\\Z")).toBe(true)
    expect(regex.check("(")).toBe(false)
  })

  it("check base64 bytes line by line, with padding, on repeated calls", () => {
    const byte = checkerOf("byte")
    for (let i = 0; i < 2; i++) {
      expect(byte.check("YWJjZA==")).toBe(true)
      expect(byte.check("YWJjZA=")).toBe(false)
      expect(byte.check("!!!!\nYWJj")).toBe(true)
    }
  })
})

describe("number formats", () => {
  it("agree with ajv-formats on every sample", () => {
    for (const [name, checker] of NUMBER_FORMATS)
      for (const value of NUMBERS)
        expect([name, value, checker.check(value)]).toEqual([name, value, referenceCheck(name, value)])
  })

  it("check the int32 limits and integers", () => {
    const int32 = NUMBER_FORMATS.get("int32")
    const int64 = NUMBER_FORMATS.get("int64")
    expect([2 ** 31 - 1, 2 ** 31, -(2 ** 31), -(2 ** 31) - 1, 1.5].map((n) => int32?.check(n))).toEqual([
      true,
      false,
      true,
      false,
      false,
    ])
    expect([2 ** 53 + 2, 1.5, Number.NaN].map((n) => int64?.check(n))).toEqual([true, false, false])
    expect(NUMBER_FORMATS.get("double")?.check(Number.NaN)).toBe(true)
    expect(NUMBER_FORMATS.get("float")?.compare).toBeNull()
  })
})

const DATES = ["", "2020-01-01", "2020-01-02", "2019-12-31", "2020-1-1", "x"]
const TIMES = ["", "10:00:00", "10:00:00Z", "09:59:59.999+05:00", "10:00:00.5", "10:00:00.10", "x", "25:00:00"]
const DATE_TIMES = [
  "",
  "2020-01-01T10:00:00Z",
  "2020-01-01T09:00:00Z",
  "2020-01-01 10:00:00.5Z",
  "2020-01-02T00:00:00Z",
  "2020-01-01",
  "2020-01-01Tx",
  "T10:00:00Z",
]

describe("comparisons", () => {
  it("agree with ajv-formats for date, time and date-time", () => {
    const cases: readonly (readonly [string, Compare, readonly string[]])[] = [
      ["date", compareDate, DATES],
      ["time", compareTime, TIMES],
      ["date-time", (a, b) => compareDateTime(a ?? "", b ?? ""), DATE_TIMES],
    ]
    for (const [name, compare, samples] of cases) {
      const reference = referenceCompare(name)
      expect(checkerOf(name).compare).toBe(name === "date-time" ? compareDateTime : compare)
      for (const a of samples)
        for (const b of samples) expect([name, a, b, compare(a, b)]).toEqual([name, a, b, reference(a, b)])
    }
    expect(compareDate(undefined, "2020-01-01")).toBeUndefined()
    expect(compareDate("2020-01-01", undefined)).toBeUndefined()
    expect(compareTime(undefined, "10:00:00")).toBeUndefined()
    expect(compareTime("10:00:00", undefined)).toBeUndefined()
    expect(compareTime("10:00:00Z", "10:00:00+05:00")).toBe(0)
    expect(compareDateTime("2020-01-01", "2020-01-01")).toBeUndefined()
    expect(checkerOf("uri").compare).toBeNull()
  })
})

describe("format limits", () => {
  it("fail where Ajv's formatMaximum/formatMinimum/formatExclusive* keywords fail", () => {
    const samples = ["2020-01-01", "2020-06-15", "2020-12-31"]
    for (const keyword of LIMIT_OPS.keys())
      for (const limit of samples)
        for (const data of samples) {
          const validate = ajv.compile({ type: "string", format: "date", [keyword]: limit })
          const fails = limitFails(new FormatLimit(keyword, limit, compareDate), data)
          expect([keyword, limit, data, fails]).toEqual([keyword, limit, data, !validate(data)])
        }
  })

  it("never fail when the values cannot be compared", () => {
    for (const keyword of LIMIT_OPS.keys())
      expect(limitFails(new FormatLimit(keyword, "x", compareTime), "y")).toBe(false)
  })

  it("default to <= for an unknown keyword", () => {
    const limit = new FormatLimit("formatUnknown", "2020-06-15", compareDate)
    expect(limit.okStr).toBe("<=")
    expect(limit.keyword).toBe("formatUnknown")
    expect(limitFails(limit, "2020-06-16")).toBe(true)
    expect(limitFails(limit, "2020-06-15")).toBe(false)
  })
})
