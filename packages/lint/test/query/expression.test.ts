import { describe, expect, it } from "vite-plus/test"
import { compileJsonPath, validateJsonPath } from "../../src/query/expression.ts"
import { JsonPathSyntaxError, parseJsonPath } from "../../src/query/jsonpath-parser.ts"
import type { Step } from "../../src/query/types.ts"

const nodes = (source: string, lenient = false) => parseJsonPath(source, lenient).nodes
const steps = (source: string): readonly Step[] => compileJsonPath(source).steps
const dialect = (source: string) => compileJsonPath(source).dialect
const slice = (source: string) => nodes(source)[0]
const misplaced = (source: string) => compileJsonPath(source).finals.map((program) => program.source)

describe("parseJsonPath (nimma's grammar)", () => {
  it("parses members, wildcards and unions", () => {
    expect(nodes("$.a.$ref.x-y['q r'][\"s\"]")).toEqual([
      { type: "member", deep: false, value: "a" },
      { type: "member", deep: false, value: "$ref" },
      { type: "member", deep: false, value: "x-y" },
      { type: "member", deep: false, value: "q r" },
      { type: "member", deep: false, value: "s" },
    ])
    expect(nodes("$[0][01][-1][a].0['0']")).toEqual([
      { type: "member", deep: false, value: 0 },
      { type: "member", deep: false, value: 1 },
      { type: "member", deep: false, value: -1 },
      { type: "member", deep: false, value: "a" },
      { type: "member", deep: false, value: "0" },
      { type: "member", deep: false, value: "0" },
    ])
    expect(nodes("$.*[*]..*..[*]")).toEqual([
      { type: "wildcard", deep: false },
      { type: "wildcard", deep: false },
      { type: "wildcard", deep: true },
      { type: "wildcard", deep: true },
    ])
    expect(nodes("$[a,'b',0,a,][]")).toEqual([
      { type: "union", deep: false, values: ["a", "b", 0] },
      { type: "union", deep: false, values: [] },
    ])
  })

  it("reads `.[` as a deep step, as nimma does", () => {
    expect(nodes("$.a.[b]")).toEqual([
      { type: "member", deep: false, value: "a" },
      { type: "member", deep: true, value: "b" },
    ])
  })

  it("parses slices and the length script", () => {
    expect(slice("$[1:]")).toEqual({ type: "slice", deep: false, values: [1, Number.POSITIVE_INFINITY, 1] })
    expect(slice("$[:2]")).toEqual({ type: "slice", deep: false, values: [0, 2, 1] })
    expect(slice("$[::2]")).toEqual({ type: "slice", deep: false, values: [0, Number.POSITIVE_INFINITY, 2] })
    expect(slice("$[-3:-1:2]")).toEqual({ type: "slice", deep: false, values: [-3, -1, 2] })
    expect(slice("$[(@.length - 2)]")).toEqual({
      type: "slice",
      deep: false,
      values: [-2, Number.POSITIVE_INFINITY, 1],
    })
  })

  it("parses filters and shorthands", () => {
    expect(nodes("$[?(@.a == ')' && f(1, (2)))]")).toEqual([
      { type: "filter", deep: false, source: "@.a == ')' && f(1, (2))" },
    ])
    expect(nodes("$..*@number()")).toEqual([
      { type: "wildcard", deep: true },
      { type: "filter", deep: false, source: "@number()" },
    ])
    expect(nodes("$@@x()")).toEqual([{ type: "filter", deep: false, source: "@@x()" }])
  })

  it("parses modifiers and `$..`", () => {
    expect(parseJsonPath("$.a^~^", false)).toEqual({
      nodes: [{ type: "member", deep: false, value: "a" }],
      modifiers: ["^", "~", "^"],
      allParents: false,
    })
    expect(parseJsonPath("$..", false)).toEqual({ nodes: [], modifiers: [], allParents: true })
  })

  it("rejects what nimma does not parse", () => {
    for (const source of [
      "a",
      "$.",
      "$.a..",
      "$['a', 'b']",
      "$['open]",
      "$[?()]",
      "$[?(@.a]",
      "$[?(@.a ? 1 : 2)]",
      "$[?(/\\d/.test(@))]",
      "$[(@.length)]",
      "$[(@.length-x)]",
      "$[1:2",
      "$.a~.b",
      "$*",
    ])
      expect(() => parseJsonPath(source, false), source).toThrow(JsonPathSyntaxError)
    expect(() => parseJsonPath("a", false)).toThrow('Invalid JSONPath "a": it must start with $')
    expect(() => parseJsonPath("$.a b", false)).toThrow('unexpected " " at position 3')
  })

  it("parses jsonpath-plus syntax in lenient mode", () => {
    expect(nodes("$.paths./pets/{id}.get", true)).toEqual([
      { type: "member", deep: false, value: "paths" },
      { type: "member", deep: false, value: "/pets/{id}" },
      { type: "member", deep: false, value: "get" },
    ])
    expect(nodes("$[?(@.a ? /\\)/.test(@.b) : 'it\\'s')]", true)).toEqual([
      { type: "filter", deep: false, source: "@.a ? /\\)/.test(@.b) : 'it\\'s'" },
    ])
    expect(nodes("$[?(@.a / 2 > 1)]", true)).toEqual([{ type: "filter", deep: false, source: "@.a / 2 > 1" }])
    expect(nodes("$[?(@.a ? /x : 1)]", true)).toEqual([{ type: "filter", deep: false, source: "@.a ? /x : 1" }])
    expect(() => compileJsonPath("$[?(/open)]")).toThrow("Unclosed regular expression")
    expect(() => parseJsonPath("$[?('open)]", true)).toThrow(JsonPathSyntaxError)
  })
})

describe("compileJsonPath", () => {
  it("runs what nimma compiles as nimma, and the rest as jsonpath-plus", () => {
    expect(dialect("$.paths[*][?(@.x)]")).toBe("nimma")
    expect(dialect("$.paths./pets")).toBe("fallback")
    expect(dialect("$..[?(/\\d/.test(@.x))]")).toBe("fallback")
    expect(compileJsonPath("$.a", true).dialect).toBe("fallback")
  })

  it("applies nimma's bail-out rules (unsafe shapes go to jsonpath-plus)", () => {
    const bailed = ["$..a.b..c", "$..a..[?(@.x)].b", "$..a..*", "$..a..b.c", "$..*..a", "$..[?(@.x)]..a", "$..a..b^"]
    const kept = ["$.a", "$..a..b..c", "$..a.b", "$..a..b", "$..*.a", "$..a", "$.a..b[*]", "$..a[?(@.x)]..b"]
    for (const source of bailed) expect(dialect(source), source).toBe("fallback")
    for (const source of kept) expect(dialect(source), source).toBe("nimma")
  })

  it("trims modifiers as nimma does", () => {
    expect(compileJsonPath("$.a.b^^").up).toBe(2)
    expect(compileJsonPath("$.a.b^~")).toMatchObject({ up: 1, key: true })
    expect(compileJsonPath("$.a.b~^")).toMatchObject({ up: 0, key: true })
  })

  it("compacts `..*` followed by a step", () => {
    expect(steps("$..*.a")).toEqual([{ kind: "member", deep: true, name: "a", exact: false }])
    expect(steps("$.x..*.a")).toEqual([
      { kind: "member", deep: false, name: "x", exact: false },
      { kind: "member", deep: true, name: "a", exact: false },
    ])
    expect(steps("$.a..*")).toEqual([
      { kind: "member", deep: false, name: "a", exact: false },
      { kind: "wildcard", deep: true },
    ])
    expect(compileJsonPath("$..*.*.a", true).steps).toHaveLength(3)
  })

  it("moves the filters nimma evaluates on the matched node to `finals`", () => {
    expect(misplaced("$[?(@.a)].b")).toEqual(["@.a"])
    expect(misplaced("$..a[?(@.x)]..b")).toEqual(["@.x"])
    expect(misplaced("$.a[?(@.x)].b")).toEqual([])
    expect(misplaced("$[?(@.x)]")).toEqual([])
    expect(misplaced("$..[?(@.x)].b")).toEqual([])
    expect(misplaced("$.a..b[?(@.x)].c")).toEqual([])
    expect(steps("$[?(@.a)].b")[0]).toEqual({ kind: "wildcard", deep: false })
  })

  it("marks nimma's exact member steps and its slice quirks", () => {
    expect(steps("$..a..b")[0]).toMatchObject({ kind: "member", exact: true })
    expect(steps("$..a..b")[1]).toMatchObject({ kind: "member", exact: false })
    expect(steps("$.a[-1:]")[1]).toMatchObject({ slice: { rule: "nimma", lengthAt: 1 } })
    expect(steps("$[-1:]")[0]).toMatchObject({ slice: { rule: "nimma", lengthAt: -1 } })
    expect(steps("$.x..a[-1:]")[2]).toMatchObject({ slice: { rule: "nimma", lengthAt: 1 } })
    expect(steps("$.x..a[1:].b")[2]).toMatchObject({ slice: { rule: "none" } })
    expect(steps("$.x..[1:]")[1]).toMatchObject({ slice: { rule: "none" } })
    expect(steps("$.x..a[1:]")[2]).toMatchObject({ slice: { rule: "nimma" } })
    expect(compileJsonPath("$.a[1:]", true).steps[1]).toMatchObject({ slice: { rule: "standard", lengthAt: -1 } })
  })

  it("records nimma's fast paths and zones", () => {
    expect(compileJsonPath("$.a[0]")).toMatchObject({ fixed: true, zone: { kind: "none" } })
    expect(compileJsonPath("$")).toMatchObject({ fixed: true, zone: { kind: "none" } })
    expect(compileJsonPath("$..")).toMatchObject({ fixed: false, allParents: true, zone: { kind: "none" } })
    expect(compileJsonPath("$..a").zone).toEqual({ kind: "destroy" })
    expect(compileJsonPath("$.a.b^^^").zone).toEqual({ kind: "none" })
    expect(compileJsonPath("$[*].b^^^").zone).toEqual({ kind: "none" })
    expect(compileJsonPath("$.a..b.c").zone).toEqual({
      kind: "ops",
      key: expect.any(String),
      ops: [
        { op: "expand", key: "a" },
        { op: "allIn" },
        { op: "expand", key: "c" },
        { op: "allIn" },
        { op: "expand", key: "b" },
      ],
    })
    expect(compileJsonPath("$[a,b][?(@)][1:].*").zone).toMatchObject({
      ops: [{ op: "multiple", keys: ["a", "b"] }, { op: "resize" }, { op: "resize" }, { op: "resize" }],
    })
    expect(compileJsonPath("$.a..*", true).zone).toEqual({ kind: "none" })
  })
})

describe("validateJsonPath", () => {
  it("accepts Spectral's expressions and explains the others", () => {
    expect(validateJsonPath("$.paths[*][get,put]")).toBeNull()
    expect(validateJsonPath("$..[?(@ && @.type == 'array')]")).toBeNull()
    expect(validateJsonPath("$.paths./pets.get")).toBeNull()
    expect(validateJsonPath("paths")).toBe('Invalid JSONPath "paths": it must start with $')
    expect(validateJsonPath("$[]")).toBe('Invalid JSONPath "$[]": empty member list')
    expect(validateJsonPath("$^")).toBe('Invalid JSONPath "$^": ~ and ^ need a node to apply to')
    expect(validateJsonPath("$..~")).toBe('Invalid JSONPath "$..~": ~ and ^ need a node to apply to')
    expect(validateJsonPath("$[?(foo)]")).toBe("'foo' is not defined")
    expect(validateJsonPath("$[?(@.a ==)]")).toMatch(/^Unexpected end of expression/)
  })
})
