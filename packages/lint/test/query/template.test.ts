import { describe, expect, it } from "vite-plus/test"
import { compileTemplateExpression, rewriteTemplateExpression } from "../../src/query/template.ts"

const vars = {
  property: "name",
  error: "is wrong",
  value: [1, 2],
  path: "#/a",
  description: null,
  nested: { a: { b: "deep" } },
  zero: 0,
  print: (what: unknown) => `<${String(what)}>`,
}

const render = (source: string): string => {
  const fn = compileTemplateExpression(source)
  if (fn === null) return ""
  try {
    return String(fn(vars))
  } catch {
    return ""
  }
}

describe("compileTemplateExpression", () => {
  it("rewrites as Spectral does before parsing", () => {
    expect(rewriteTemplateExpression(" a + 'b' ")).toBe("concat(a,'b')")
    expect(rewriteTemplateExpression("property.toUpperCase()")).toBe("concat(toUpperCase(property))")
    expect(rewriteTemplateExpression("")).toBe("")
  })

  it("evaluates Spectral's message expressions", () => {
    expect(render('print("property")')).toBe("<property>")
    expect(render("property + ' ' + error")).toBe("name is wrong")
    expect(render("property.toUpperCase()")).toBe("NAME")
    expect(render("value")).toBe("1,2")
    expect(render("nested.a.b")).toBe("deep")
    expect(render("value[1]")).toBe("2")
    expect(render("value[1.7]")).toBe("2")
    expect(render("zero")).toBe("0")
    expect(render("'a\\'b\\\\c\\/\\n\\t\\r\\b\\f\\u0041\"'")).toBe("a'b\\c/\n\t\r\b\fA\"")
    expect(render('"dq"')).toBe("dq")
  })

  it("supports expr-eval's operators", () => {
    const cases: [string, string][] = [
      ["1 == 1", "true"],
      ["1 == '1'", "false"],
      ["1 != 2", "true"],
      ["2 < 3 and 3 <= 3", "true"],
      ["3 > 4 or 4 >= 4", "true"],
      ["0 and x", "false"],
      ["1 or x", "true"],
      ["1 and 0", "false"],
      ["0 or 0", "false"],
      ["2 in [1, 2]", "true"],
      ["'b' in 'abc'", "true"],
      ["'bc' in 'abc'", "false"],
      ["2 in 5", "false"],
      ["'a' || 'b'", "ab"],
      ["[1] || [2]", "1,2"],
      ["7 - 2 * 3 / 2 % 2", "6"],
      ["2 ^ 3 ^ 2", "512"],
      ["-zero", "0"],
      ["not zero", "true"],
      ["1 ? 'y' : 'n'", "y"],
      ["0 ? 'y' : 'n'", "n"],
      ["(1)", "1"],
      ["[]", ""],
      ["true", "true"],
      ["false", "false"],
      ["PI > 3 and E > 2", "true"],
      ["0x10", "16"],
      [".5 + .5", "0.50.5"],
      ["1e2", "100"],
    ]
    for (const [source, result] of cases) expect(render(source), source).toBe(result)
  })

  it("returns null for blocked or unparsable expressions", () => {
    for (const source of [
      "constructor",
      "process.exit()",
      "require('fs')",
      "a.constructor",
      "offset",
      "",
      "1 +",
      "(1",
      "'open",
      "'\\x'",
      "#",
      "a.",
      "1 2",
      "[1,",
      "a ? b",
      "f(1",
      "'\\uZZZZ'",
      "a)]",
      "1 + + 2",
    ])
      expect(compileTemplateExpression(source), source).toBeNull()
  })

  it("throws at evaluation for undefined variables, prototype access and non-functions", () => {
    expect(render("description")).toBe("null")
    for (const source of ["missing", "prototype", "__proto__", "nested.prototype", "error(1)", "value[5].x"]) {
      const fn = compileTemplateExpression(source)
      expect(fn, source).not.toBeNull()
      expect(() => fn?.(vars), source).toThrow()
    }
  })
})
