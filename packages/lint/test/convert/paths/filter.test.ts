import { describe, expect, it } from "vite-plus/test"
import jsep from "jsep"
import { lowerFilter } from "../../../src/convert/paths/filter.ts"

const checks = (text: string) => {
  const lowered = lowerFilter(text)
  return "checks" in lowered ? lowered.checks : lowered.failure
}

describe("lowerFilter", () => {
  it("lowers comparisons with literals", () => {
    expect(checks("@.in == 'query'")).toEqual([{ field: "in", const: "query" }])
    expect(checks("'query' === @.in")).toEqual([{ field: "in", const: "query" }])
    expect(checks("@.in != 'query'")).toEqual([{ not: { field: "in", const: "query" } }])
    expect(checks("@.x == null")).toEqual([{ field: "x", undefined: true }])
    expect(checks("@.x !== undefined")).toEqual([{ field: "x", defined: true }])
    expect(checks("@ == 3")).toEqual([{ const: 3 }])
  })

  it("lowers conjunctions, alternatives, negation and member tests", () => {
    expect(checks("@.a && !@.b")).toEqual([
      { field: "a", truthy: true },
      { field: "b", falsy: true },
    ])
    expect(checks("@.in == 'query' || @.in == 'path' || @.in == 'header'")).toEqual([
      { field: "in", enum: ["query", "path", "header"] },
    ])
    expect(checks("!(@.in == 'query')")).toEqual([{ not: { field: "in", const: "query" } }])
    expect(checks("@property == 'x'")).toEqual([{ field: "@key", const: "x" }])
    expect(checks("@['x-a'].b")).toEqual([{ field: "x-a.b", truthy: true }])
    expect(checks("@['a.b']")).toEqual([{ field: "/a.b", truthy: true }])
    expect(checks("@['a/b~']")).toEqual([{ field: "/a~1b~0", truthy: true }])
  })

  it("lowers `in` and `.match()`", () => {
    expect(checks("@.in in ['query', 'path']")).toEqual([{ field: "in", enum: ["query", "path"] }])
    expect(checks("'x-internal' in @")).toEqual([{ field: "x-internal", defined: true }])
    expect(checks("'b' in @.a")).toEqual([{ field: "a.b", defined: true }])
    expect(checks("@.name.match(/^x-/)")).toEqual([{ field: "name", pattern: "^x-" }])
    expect(checks("@.name.match(/^x-/i)")).toEqual([{ field: "name", pattern: "/^x-/i" }])
    expect(checks("@property.match('^x')")).toEqual([{ field: "@key", pattern: "^x" }])
  })

  it("fails on what has no check", () => {
    expect(checks("@.a == @.b")).toContain("a comparison of two members")
    expect(checks("@.a > 1")).toContain(`the operator ">"`)
    expect(checks("@.a || @.b")).toContain(`"||" of anything but values of one member`)
    expect(checks("@.a == 1 || @.b == 2")).toContain(`"||" of anything but values of one member`)
    expect(checks("@.a != 1 || @.a == 2")).toContain(`"||" of anything but values of one member`)
    expect(checks("!(@.a && @.b)")).toContain(`"!" of several conditions`)
    expect(checks("@.a.toLowerCase()")).toContain(`the function "toLowerCase"`)
    expect(checks("check(@.a)")).toContain("a function call")
    expect(checks("@.a[x]")).toContain("a computed member that is not a string")
    expect(checks("@.a.match(@.b)")).toContain("a match with something other than a regular expression")
    expect(checks("@.a.match(1)")).toContain("a match with something other than a regular expression")
    expect(checks("@.a in 'x'")).toContain(`"in" with something other than a list`)
    expect(checks("@.a in [@.b]")).toContain(`"in" with a list of something other than literals`)
    expect(checks("'a' in x")).toContain(`"in" on something other than a member of the current node`)
    expect(checks("x.a == 1")).toContain("an expression that names no member of the current node")
    expect(checks("@.a in [1,,2]")).toEqual([{ field: "a", enum: [1, 2] }])
    expect(checks("x == 1")).toContain("an expression that names no member of the current node")
    expect(checks("@parent")).toContain(`the selector "@parent"`)
    expect(checks("1")).toContain(`the expression "Literal"`)
    expect(checks("@.a ==")).toContain("an expression the parser cannot read")
  })

  it("leaves the parser's shared configuration as it was", () => {
    lowerFilter("@.a in ['x']")
    expect(jsep.additional_identifier_chars.has("@")).toBe(false)
    expect(Object.hasOwn(jsep.binary_ops, "in")).toBe(false)
    jsep.addIdentifierChar("@")
    jsep.addBinaryOp("in", 7)
    try {
      expect(checks("@.a in ['x']")).toEqual([{ field: "a", enum: ["x"] }])
      expect(jsep.additional_identifier_chars.has("@")).toBe(true)
    } finally {
      jsep.removeIdentifierChar("@")
      jsep.removeBinaryOp("in")
    }
  })
})
