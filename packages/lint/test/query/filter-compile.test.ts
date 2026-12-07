import type { JsonPath, Segment } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { compileFilter, CONTAINERS, impliesObject, keyEquality } from "../../src/query/filter-compile.ts"
import { ExpressionSyntaxError, parseFilterExpression } from "../../src/query/filter-parser.ts"
import type { Dialect, FilterScope } from "../../src/query/types.ts"

/** A scope for the node at `path` of `root`. */
const scopeAt = (root: unknown, path: JsonPath): FilterScope => {
  const values: unknown[] = [root]
  for (const key of path) values.push((values.at(-1) as Record<string, unknown>)[String(key)])
  const depth = path.length
  return {
    value: values[depth],
    key: depth > 0 ? (path[depth - 1] as Segment) : null,
    root,
    ancestor: (levels) => (depth >= levels ? values[depth - levels] : undefined),
    ancestorKey: (levels) => (depth > levels ? path[depth - levels - 1] : undefined),
    path: () => path,
  }
}

const doc = { a: { b: { c: 1, d: "text", e: [1, 2, 3], f: null } }, list: [{ x: 1 }, { x: 2 }], "200": { ok: true } }

const holds = (source: string, path: JsonPath, dialect: Dialect = "nimma"): boolean =>
  compileFilter(source, dialect).run(scopeAt(doc, path))

describe("compileFilter: identifiers", () => {
  it("reads the node, its key, the root and nimma's shorthands", () => {
    expect(holds("@.c === 1", ["a", "b"])).toBe(true)
    expect(holds("@property === 'b'", ["a", "b"])).toBe(true)
    expect(holds("@property === 1", ["list", 1])).toBe(true)
    expect(holds("@root.list.length === 2", ["a"])).toBe(true)
    expect(holds("@string()", ["a", "b", "d"])).toBe(true)
    expect(holds("@number && @ > 0", ["a", "b", "c"])).toBe(true)
    expect(holds("@boolean()", ["200", "ok"])).toBe(true)
    expect(holds("@scalar()", ["a", "b", "f"])).toBe(true)
    expect(holds("@scalar()", ["a"])).toBe(false)
    expect(holds("@array()", ["a", "b", "e"])).toBe(true)
    expect(holds("@null()", ["a", "b", "f"])).toBe(true)
    expect(holds("@object()", ["a", "b"])).toBe(true)
    expect(holds("@object()", ["a", "b", "f"])).toBe(false)
    expect(holds("@integer()", ["a", "b", "c"])).toBe(true)
    expect(holds("@.x === undefined", ["a"])).toBe(true)
    expect(holds("index === undefined", ["a"])).toBe(true)
  })

  it("gives @parent as nimma and jsonpath-plus do: the grandparent (the parent of the filtered container)", () => {
    expect(holds("@parent === @root", ["a", "b"])).toBe(true)
    expect(holds("@parent === undefined", ["a"])).toBe(true)
    expect(holds("@parent.b.c === 1", ["a", "b", "c"])).toBe(true)
    expect(holds("@parent.b.c === 1", ["a", "b", "c"], "fallback")).toBe(true)
    expect(holds("@parent === @root", ["a", "b"], "fallback")).toBe(true)
  })

  it("gives @parentProperty and @path", () => {
    expect(holds("@parentProperty === 'a'", ["a", "b"])).toBe(true)
    expect(holds("@parentProperty === undefined", ["a"])).toBe(true)
    expect(holds(`@path === "$['list'][1]['x']"`, ["list", 1, "x"])).toBe(true)
    expect(holds(`@path === "$[200]['ok']"`, ["200", "ok"], "fallback")).toBe(true)
    expect(holds(`@path === "$['200']['ok']"`, ["200", "ok"])).toBe(true)
    expect(compileFilter("@parent", "nimma").usesContext).toBe(true)
    expect(compileFilter("@.x", "nimma").usesContext).toBe(false)
  })

  it("rejects unknown identifiers and shorthands", () => {
    expect(() => compileFilter("foo", "nimma")).toThrow("'foo' is not defined")
    expect(() => compileFilter("@foo()", "nimma")).toThrow("Unsupported shorthand '@foo'")
    expect(() => compileFilter("@@custom()", "nimma")).toThrow(ExpressionSyntaxError)
    expect(() => compileFilter("'a'(1)", "nimma")).toThrow("Only method calls are supported")
    expect(holds("@(1) === @", ["a"])).toBe(true)
  })
})

describe("compileFilter: operators", () => {
  it("evaluates JavaScript operators", () => {
    const cases = [
      "@.c == '1'",
      "@.c != 2",
      "@.c !== '1'",
      "@.c < 2 && @.c <= 1 && @.c > 0 && @.c >= 1",
      "@.c + 1 === 2 && @.d + 1 === 'text1'",
      "@.c - 1 === 0 && @.c * 4 === 4 && @.c / 2 === 0.5 && 5 % 3 === 2 && 2 ** 3 === 8",
      "(1 | 2) === 3 && (3 & 1) === 1 && (3 ^ 1) === 2 && 1 << 2 === 4 && -8 >> 1 === -4 && -1 >>> 31 === 1",
      "!@.missing && -@.c === -1 && +'2' === 2 && ~0 === -1 && void 0 === undefined",
      "@.missing || @.c",
      "@.f ?? true",
      "@.c ? true : false",
      "@.missing ? false : true",
      "[1, 2].length === 2",
    ]
    for (const source of cases) expect(holds(source, ["a", "b"]), source).toBe(true)
    expect(holds("@.f ?? false", ["a", "b"])).toBe(false)
  })

  it("rewrites `in` to includes and `~=` to a regular expression test", () => {
    expect(holds("@.c in [1, 2]", ["a", "b"])).toBe(true)
    expect(holds("@.c in 'abc'", ["a", "b"])).toBe(false)
    expect(holds("'ex' in @.d", ["a", "b"])).toBe(true)
    expect(holds("@property ~= '^[a-c]$'", ["a", "b"])).toBe(true)
    expect(holds("@.c ~= 1", ["a", "b"])).toBe(true)
    expect(holds("@.d ~= /^te/", ["a", "b"])).toBe(true)
    expect(() => compileFilter("@.d ~= @.x", "nimma")).toThrow("Expected string")
  })

  it("calls methods, with @property converted to a string for string methods", () => {
    expect(holds("@.d.startsWith('te')", ["a", "b"])).toBe(true)
    expect(holds("@property.startsWith('1')", ["list", 1])).toBe(true)
    expect(holds("@property.toFixed(1) === '1.0'", ["list", 1])).toBe(true)
    expect(holds("@['d']['toUpperCase']() === 'TEXT'", ["a", "b"])).toBe(true)
    expect(holds("@.d.match(/x/)[0] === 'x'", ["a", "b"])).toBe(true)
  })

  it("returns no match where nimma's generated code would throw", () => {
    expect(holds("@.f.x", ["a", "b"])).toBe(false)
    expect(holds("@.d.push(1)", ["a", "b"])).toBe(false)
  })
})

const object = (source: string): boolean => impliesObject(parseFilterExpression(source))
const key = (source: string): string | undefined => keyEquality(parseFilterExpression(source))

describe("pre-checks", () => {
  it("finds expressions that only hold for objects and arrays", () => {
    for (const source of [
      "@.a",
      "@.a.b",
      "@.a.includes('x')",
      "@.x.y()",
      "@.x && @property === 'a'",
      "@property === 'a' && @.x",
      "@.x || @.y",
      "@.type === 'array'",
      "'array' == @.type",
      "@.x !== void 0",
      "@.x != null",
      "@.x !== undefined",
    ])
      expect(object(source), source).toBe(true)
    for (const source of [
      "@",
      "@.length",
      "@.constructor",
      "@[0]",
      "@[@.x]",
      "@.x || @property",
      "@.x === null",
      "@.x !== 1",
      "@.x === @.y",
      "@.x < 1",
      "@property === 'a'",
      "f(@.x)",
    ])
      expect(object(source), source).toBe(false)
    expect(compileFilter("@.x", "nimma").objectOnly).toBe(true)
  })

  it("finds a top-level @property equality", () => {
    expect(key("@property === 'a'")).toBe("a")
    expect(key("'a' === @property")).toBe("a")
    expect(key("@.x && @property == 'b'")).toBe("b")
    expect(key("@property == '1'")).toBeUndefined()
    expect(key("@property === 1")).toBeUndefined()
    expect(key("@property !== 'a'")).toBeUndefined()
    expect(key("@property === 'a' || @.x")).toBeUndefined()
    expect(key("@.x")).toBeUndefined()
    expect(key("@.x === 'a'")).toBeUndefined()
  })

  it("has a program for every container", () => {
    expect(CONTAINERS.run(scopeAt(doc, ["a"]))).toBe(true)
    expect(CONTAINERS.run(scopeAt(doc, ["a", "b", "c"]))).toBe(false)
  })
})
