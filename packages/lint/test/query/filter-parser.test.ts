import { describe, expect, it } from "vite-plus/test"
import { ExpressionSyntaxError, parseFilterExpression } from "../../src/query/filter-parser.ts"

const at = { kind: "identifier", name: "@" }
const lit = (value: unknown) => ({ kind: "literal", value })
const prop = (name: string) => ({ kind: "member", object: at, property: lit(name) })

describe("parseFilterExpression", () => {
  it("parses literals", () => {
    expect(parseFilterExpression("1.5e3")).toEqual(lit(1500))
    expect(parseFilterExpression("2E-1")).toEqual(lit(0.2))
    expect(parseFilterExpression(".5")).toEqual(lit(0.5))
    expect(parseFilterExpression("1.")).toEqual(lit(1))
    expect(parseFilterExpression(`'a\\'b\\n\\t\\r\\b\\f\\v\\x'`)).toEqual(lit("a'b\n\t\r\b\f\vx"))
    expect(parseFilterExpression('"q"')).toEqual(lit("q"))
    expect(parseFilterExpression("true")).toEqual(lit(true))
    expect(parseFilterExpression("false")).toEqual(lit(false))
    expect(parseFilterExpression("null")).toEqual(lit(null))
    expect(parseFilterExpression("/a[/]\\//gi")).toEqual(lit(/a[/]\//gi))
    expect(parseFilterExpression("[1, 'a']")).toEqual({ kind: "array", elements: [lit(1), lit("a")] })
    expect(parseFilterExpression("[]")).toEqual({ kind: "array", elements: [] })
  })

  it("parses members, calls and @ identifiers", () => {
    expect(parseFilterExpression("@.a")).toEqual(prop("a"))
    expect(parseFilterExpression("@ . $ref")).toEqual(prop("$ref"))
    expect(parseFilterExpression("@['x-y']")).toEqual({ kind: "member", object: at, property: lit("x-y") })
    expect(parseFilterExpression("@property.match(/x/)")).toEqual({
      kind: "call",
      callee: { kind: "member", object: { kind: "identifier", name: "@property" }, property: lit("match") },
      args: [lit(/x/)],
    })
    expect(parseFilterExpression("@string()")).toEqual({
      kind: "call",
      callee: { kind: "identifier", name: "@string" },
      args: [],
    })
    expect(parseFilterExpression("ünï")).toEqual({ kind: "identifier", name: "ünï" })
  })

  it("applies jsep's precedences and associativity", () => {
    expect(parseFilterExpression("1 + 2 * 3")).toEqual({
      kind: "binary",
      operator: "+",
      left: lit(1),
      right: { kind: "binary", operator: "*", left: lit(2), right: lit(3) },
    })
    expect(parseFilterExpression("1 - 2 - 3")).toEqual({
      kind: "binary",
      operator: "-",
      left: { kind: "binary", operator: "-", left: lit(1), right: lit(2) },
      right: lit(3),
    })
    expect(parseFilterExpression("2 ** 3 ** 2")).toEqual({
      kind: "binary",
      operator: "**",
      left: lit(2),
      right: { kind: "binary", operator: "**", left: lit(3), right: lit(2) },
    })
    expect(parseFilterExpression("1 + 1 in [2]")).toEqual({
      kind: "binary",
      operator: "+",
      left: lit(1),
      right: { kind: "binary", operator: "in", left: lit(1), right: { kind: "array", elements: [lit(2)] } },
    })
    expect(parseFilterExpression("a !== b")).toMatchObject({ operator: "!==" })
    expect(parseFilterExpression("@.a ~= 'x'")).toMatchObject({ operator: "~=" })
    expect(parseFilterExpression("(1 + 2) * 3")).toMatchObject({ operator: "*", left: { operator: "+" } })
  })

  it("parses unary operators, void and the conditional operator", () => {
    expect(parseFilterExpression("!@.a")).toEqual({ kind: "unary", operator: "!", argument: prop("a") })
    expect(parseFilterExpression("- -1")).toEqual({
      kind: "unary",
      operator: "-",
      argument: { kind: "unary", operator: "-", argument: lit(1) },
    })
    expect(parseFilterExpression("void 0")).toEqual({ kind: "unary", operator: "void", argument: lit(0) })
    expect(parseFilterExpression("voidx")).toEqual({ kind: "identifier", name: "voidx" })
    expect(parseFilterExpression("a ? b : c ? d : e")).toEqual({
      kind: "conditional",
      test: { kind: "identifier", name: "a" },
      consequent: { kind: "identifier", name: "b" },
      alternate: {
        kind: "conditional",
        test: { kind: "identifier", name: "c" },
        consequent: { kind: "identifier", name: "d" },
        alternate: { kind: "identifier", name: "e" },
      },
    })
  })

  it("rejects what jsep or nimma reject", () => {
    const bad = [
      "",
      "1e",
      "1a",
      "'open",
      "/open",
      "/(/",
      "this",
      "@.a, @.b",
      "typeof @",
      "@.",
      "@.0",
      "(1",
      "@[1",
      "f(1,",
      "f(1 2)",
      "a ? b",
      "a =",
      "#",
      "a inx",
    ]
    for (const source of bad) expect(() => parseFilterExpression(source), source).toThrow(ExpressionSyntaxError)
    expect(() => parseFilterExpression("1 +")).toThrow("Unexpected end of expression")
  })
})
