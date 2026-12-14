import type { JsonPath } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { compileJsonPath, validateJsonPath } from "../../src/query/expression.ts"
import { QueryPlan } from "../../src/query/plan.ts"
import { compilePlus, PlusRun, toPathArray } from "../../src/query/plus.ts"

const doc = {
  a: { b: { c: 1 }, tag: "A", s: "xy", e: "" },
  list: [{ x: 1 }, { x: 2 }, { y: 3 }],
  tag: "R",
  "*": { w: 1 },
  "~": 2,
}

/** Matches of an expression run by the jsonpath-plus port, as `path value` lines. */
const matches = (expression: string, root: unknown = doc, circular = false): string[] => {
  const out: string[] = []
  new PlusRun(root, (path, value) => out.push(`${path.join("/")} ${JSON.stringify(value)}`), circular).run(
    compilePlus(expression),
  )
  return out
}

describe("toPathArray (jsonpath-plus 10.4.0)", () => {
  it("splits members, brackets, filters, value types, ^ and ~", () => {
    expect(toPathArray("$.paths[/health]..responses[*]")).toEqual(["$", "paths", "/health", "..", "responses", "*"])
    expect(toPathArray("$[a,'b'].c^^.d~")).toEqual(["$", "a,'b", "c", "^", "^", "d", "~"])
    expect(toPathArray("$.a[?(@.x === 'y.z')]@string()")).toEqual(["$", "a", "?(@.x === 'y.z')", "@string()"])
    expect(toPathArray("$['a.b~c'].")).toEqual(["$", "a.b~c"])
    // a step holding `#` and digits is the filter set aside under that number: there is none, so `undefined`
    expect(toPathArray("$.a[#9]")).toEqual(["$", "a", undefined])
  })
})

describe("compilePlus", () => {
  it("rejects what this port does not run", () => {
    expect(() => compilePlus("$.a[(@.length-1)]^")).toThrow('unsupported "(@.length-1)"')
    expect(() => compilePlus("$.a@other()^")).toThrow('unsupported "@other()"')
    expect(() => compilePlus("$.a.@foo^")).toThrow('unsupported "@foo"')
    expect(() => compilePlus("$.a[?(@.b[?(@.c)])]^")).toThrow("unsupported")
    expect(() => compilePlus("$.a[#9]^")).toThrow('unsupported "#n"')
  })

  it("compiles `$` alone to the root", () => {
    expect(matches("$")).toEqual([` ${JSON.stringify(doc)}`])
  })
})

describe("PlusRun (jsonpath-plus' trace)", () => {
  it("follows members, wildcards and unions, and applies ^ and ~ after more steps", () => {
    expect(matches("$.a.b^.tag")).toEqual(['a/tag "A"'])
    expect(matches("$.list[*].x^~")).toEqual(["list/0 0", "list/1 1"])
    expect(matches("$[a,tag].b")).toEqual(['a/b {"c":1}'])
    expect(matches("$.a.missing^")).toEqual([])
    expect(matches("$.a.b^^^^")).toEqual([])
  })

  it("tries a member literally after a wildcard or an escaped member", () => {
    expect(matches("$.*.*.w")).toEqual([])
    expect(matches("$.`*.w")).toEqual(["*/w 1"])
    expect(matches("$.`missing")).toEqual([])
    expect(matches("$.*.c")).toEqual([])
    expect(matches("$.*.b.c")).toEqual(["a/b/c 1"])
  })

  it("reads strings as jsonpath-plus does: own indexes and `length`, nothing on an empty string", () => {
    expect(matches("$.a.s.length")).toEqual(["a/s/length 2"])
    expect(matches("$.a.s.1")).toEqual(['a/s/1 "y"'])
    expect(matches("$.a.s.5")).toEqual([])
    expect(matches("$.a.s.x")).toEqual([])
    expect(matches("$.a.e.length")).toEqual([])
    expect(matches("$.tag.*")).toEqual([])
  })

  it("descends with `..`, values first, into objects and null", () => {
    expect(matches("$..c")).toEqual(["a/b/c 1"])
    expect(matches("$.list..x^~")).toEqual(["list/0 0", "list/1 1"])
    expect(matches("$..", { a: null })).toEqual([' {"a":null}', "a null"])
  })

  it("cuts cycles below `..` when asked", () => {
    const cyclic: Record<string, unknown> = { k: 1 }
    cyclic["self"] = cyclic
    expect(matches("$..k", cyclic, true)).toEqual(["k 1", "self/k 1"])
  })

  it("applies slices with jsonpath-plus' defaults, and `^` after them", () => {
    expect(matches("$.list[1:]^~")).toEqual(['list "list"', 'list "list"'])
    expect(matches("$.list[-1:].y")).toEqual(["list/2/y 3"])
    expect(matches("$.list[0:3:2].x")).toEqual(["list/0/x 1"])
    expect(matches("$.a[0:1]")).toEqual([])
  })

  it("evaluates filters with jsonpath-plus' scope", () => {
    expect(matches("$.list[?(@.x > 1)]^~")).toEqual(['list "list"'])
    expect(matches("$.a[?(@parent.tag === 'R' && @parentProperty === 'a')]~")).toEqual([
      'a/b "b"',
      'a/tag "tag"',
      'a/s "s"',
      'a/e "e"',
    ])
    expect(matches(`$.list[?(@path === "$['list'][2]")]^`)).toEqual([`list ${JSON.stringify(doc.list)}`])
    expect(matches("$[?(@parentProperty === null && @parent === null && @property === '~')]")).toEqual([" 2"])
  })

  it("tests value types and stops there", () => {
    expect(matches("$.list[*]@object()")).toEqual(['list/0 {"x":1}', 'list/1 {"x":2}', 'list/2 {"y":3}'])
    expect(matches("$.a.*@string().x")).toEqual(['a/tag "A"', 'a/s "xy"', 'a/e ""'])
    expect(matches("$.a.*@scalar()")).toEqual(['a/tag "A"', 'a/s "xy"', 'a/e ""'])
    expect(matches("$.list.*.*@integer()")).toEqual(["list/0/x 1", "list/1/x 2", "list/2/y 3"])
    expect(matches("$.list.*.*@number()").length).toBe(3)
    expect(matches("$.*@nonFinite()")).toEqual([])
    expect(matches("$.*@boolean()")).toEqual([])
    expect(matches("$.*@undefined()")).toEqual([])
    expect(matches("$.*@function()")).toEqual([])
    expect(matches("$.*@array()")).toEqual([`list ${JSON.stringify(doc.list)}`])
    expect(matches("$.*@null()", { n: null })).toEqual(["n null"])
    expect(matches("$.*@nonFinite()", { n: Number.POSITIVE_INFINITY })).toEqual(["n null"])
  })

  it("goes on from the same node after `$`, which drops the parent, and gives the root's property as null", () => {
    expect(matches("$.a.$.tag")).toEqual(['a/tag "A"'])
    expect(matches("$.a.$.b^")).toEqual([`a ${JSON.stringify(doc.a)}`])
    expect(matches("$.~", { a: 1 })).toEqual([" null"])
  })

  it("reports paths as Spectral receives them (`toPathString`, then lodash's `toPath`)", () => {
    expect(matches("$.list[0]^~")).toEqual(['list "list"'])
    expect(matches("$.it's^", { "it's": { a: 1 } })).toEqual([` {"it's":{"a":1}}`])
    expect(matches("$.q.*^", { q: { "a'b": 1 } })).toEqual(['q {"a\'b":1}'])
    expect(matches("$.q.*~", { q: { "a'b": 1 } })).toEqual(["q/'a'b' \"a'b\""])
  })
})

/** Matches of a plan, as `expression:path` lines. */
const hits = (expressions: string[], root: unknown): string[] => {
  const out: string[] = []
  new QueryPlan(expressions).run(root, (index, path: JsonPath) => out.push(`${index}:${path.join("/")}`))
  return out
}

describe("jsonpath-plus expressions in a QueryPlan", () => {
  it("runs them after the fallback walk, before nimma's", () => {
    expect(hits(["$.a", "$..b^.tag", "$..a.b..c", "$..b..c"], doc)).toEqual(["0:a", "2:a/b/c", "1:a/tag", "3:a/b/c"])
    expect(compileJsonPath("$.a.b^.s").dialect).toBe("fallback")
  })

  it("is valid when only jsonpath-plus reads it, and keeps the first error otherwise", () => {
    expect(validateJsonPath("$.paths[/x]^.y")).toBeNull()
    expect(validateJsonPath("a^.b")).toContain("it must start with $")
    expect(validateJsonPath("$.a[(@x)]^.b")).toContain('unexpected "["')
  })
})
