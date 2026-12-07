// Differential tests of the helpers Spectral takes from libraries: lodash's `toPath` and `get` (`then.field`),
// jsonpath-plus (`then.field` expressions) and expr-eval with Spectral's rewriting (`#{{...}}` message templates).

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { selectField } from "../../src/query/field.ts"
import { toFieldPath } from "../../src/query/field-path.ts"
import { compileTemplateExpression } from "../../src/query/template.ts"

const require = createRequire(import.meta.url)
const spectralRequire = createRequire(require.resolve("@stoplight/spectral-core"))
const lodash = spectralRequire("lodash") as {
  toPath(path: string): string[]
  get(object: unknown, path: string): unknown
}
const { JSONPath } = spectralRequire("jsonpath-plus") as {
  JSONPath: (options: {
    path: string
    json: unknown
    resultType: "all"
    callback: (result: { path: string; value: unknown }) => void
  }) => unknown
}
const { Parser } = spectralRequire("expr-eval-fork") as {
  Parser: new () => { functions: Record<string, unknown>; evaluate(expression: string, values: unknown): unknown }
}

describe("toFieldPath and selectField follow lodash", () => {
  const fields = [
    "a",
    "a.b",
    "a[0].c",
    "a['b.c']",
    'a["x"]',
    ".a",
    "a..b",
    "a[]",
    "a[-1]",
    "a[1.5]",
    "a.b.",
    "",
    "[0]",
    "a[b]",
    "a.0",
    "x[0]",
    "x.0.c",
    "s.length",
    "s.1",
    "n.x",
    "a['q\\'t']",
    "[]",
    "a]b",
    "a[0",
  ]
  const value = { a: { b: 1, "b.c": 2, 0: "z", x: 5 }, "a.b": 3, x: [{ c: 4 }], s: "str", n: null, "": 6, "a]b": 7 }

  it("toPath", () => {
    for (const field of fields) expect(toFieldPath(field), field).toEqual(lodash.toPath(field))
  })

  it("get", () => {
    for (const field of fields) {
      const [target] = selectField(value, field)
      expect(target?.value, field).toEqual(lodash.get(value, field))
      expect(target?.path, field).toEqual(lodash.toPath(field))
    }
  })
})

describe("selectField follows jsonpath-plus for fields starting with $", () => {
  const value = {
    servers: [{ $ref: "#/a", url: "u" }, { url: "v" }],
    tags: { a: { name: "x" }, b: { name: "y" } },
    list: [1, 2, 3, 4],
  }
  const fields = [
    "$",
    "$.servers.*.$ref",
    "$.servers[*].url",
    "$.tags.*.name",
    "$..name",
    "$.list[1:3]",
    "$.list[-1:]",
    "$.tags[?(@.name === 'y')]",
    "$.tags.*~",
    "$.servers[0].url^",
    "$.nothing",
  ]

  it("paths and values", () => {
    for (const field of fields) {
      const expected: { path: string[]; value: unknown }[] = []
      JSONPath({
        path: field,
        json: value,
        resultType: "all",
        callback: (result) => expected.push({ path: lodash.toPath(result.path.slice(1)), value: result.value }),
      })
      if (expected.length === 0) expected.push({ path: [], value: undefined })
      expect(selectField(value, field), field).toEqual(expected)
    }
  })
})

const print = (type: unknown): string => (typeof type === "string" ? `<${type}>` : "")

describe("compileTemplateExpression follows Spectral's expr-eval replacer", () => {
  const values = {
    property: "name",
    error: "is wrong",
    value: [1, 2],
    path: "#/a",
    description: null,
    nested: { a: { b: "deep" } },
    zero: 0,
  }

  /** Spectral's `Replacer.print` for one `#{{...}}` placeholder. */
  const spectral = (identifier: string): string => {
    const parser = new Parser()
    parser.functions["toUpperCase"] = (v: unknown) => String(v).toUpperCase()
    parser.functions["concat"] = (...args: unknown[]) => args.map(String).join("")
    parser.functions["print"] = print
    let expression = identifier.trim()
    if (/constructor|process|require|global|mainModule|fs|child_process/.test(expression)) return ""
    try {
      expression = expression
        .replace(/(\S+)\.toUpperCase\(\)/g, "toUpperCase($1)")
        .replace(/\s*\+\s*/g, ",")
        .replace(/^(.+)$/, "concat($1)")
      return String(parser.evaluate(expression, values))
    } catch {
      return ""
    }
  }

  const ours = (identifier: string): string => {
    const fn = compileTemplateExpression(identifier)
    try {
      return fn === null ? "" : String(fn({ ...values, print }))
    } catch {
      return ""
    }
  }

  it("on Spectral's message templates and the expression forms they use", () => {
    const expressions = [
      'print("property")',
      'print("value")',
      "print(1)",
      "property",
      "error",
      "description",
      "missing",
      "property + ' ' + error",
      "property.toUpperCase()",
      "value",
      "value[0]",
      "nested.a.b",
      "path",
      "zero",
      "'quoted \\' text'",
      "1 == 1",
      "1 != '1'",
      "2 > 1 and 1 < 2",
      "0 or 1",
      "1 ? 'y' : 'n'",
      "not zero",
      "-zero",
      "2 ^ 3",
      "7 % 4",
      "6 / 3 * 2 - 1",
      "'a' || 'b'",
      "[1, 2] || [3]",
      "2 in value",
      "'b' in 'abc'",
      "(1)",
      "[]",
      "true",
      "constructor",
      "process",
      "1 +",
      "offset",
      "",
      "a ? b",
    ]
    for (const expression of expressions) expect(ours(expression), expression).toBe(spectral(expression))
  })
})
