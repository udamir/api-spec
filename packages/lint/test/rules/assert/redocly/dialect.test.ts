// The Redocly dialect beyond Redocly's own tests: JavaScript's semantics of the ported assertions on odd values, the
// schema assertion's closed objects, definitions Redocly rejects, and the typed walk over model nodes (members, `$ref`
// chains, ancestors).

import type { JsonPath, ModelNode } from "../../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { runAssertion } from "../../../../src/rules/assert/redocly/apply.ts"
import { asserts, buildAssertCustomFunction } from "../../../../src/rules/assert/redocly/asserts.ts"
import {
  escapePointerFragment,
  joinPointer,
  Location,
  pointerPath,
} from "../../../../src/rules/assert/redocly/location.ts"
import { TYPE_TABLES, typeOfKind } from "../../../../src/rules/assert/redocly/positions.ts"
import { fileName, redoclyRule } from "../../../../src/rules/assert/redocly/rule.ts"
import { compareJs, isOrdered, keysOf, memberOf, regexFromString } from "../../../../src/rules/assert/redocly/utils.ts"
import {
  membersAt,
  resolveIn,
  resolver,
  typedAncestors,
  type WalkEnv,
} from "../../../../src/rules/assert/redocly/walk.ts"

const base = new Location({ absoluteRef: "a.yaml" }, "#/x")
const ctx = { baseLocation: base }

const run = (name: string, value: unknown, condition: unknown) => {
  const fn = asserts[name]
  if (fn === undefined) throw new Error(name)
  return fn(value, condition, ctx).map((result) => ({
    message: result.message,
    pointer: result.location?.pointer,
    key: result.location?.reportOnKey === true,
  }))
}

describe("Redocly's assertions on odd values", () => {
  it("report list items at their key, numbers as numbers", () => {
    expect(run("enum", [1, 2], [2])).toEqual([
      { message: "1 should be one of the predefined values", pointer: "#/x/1", key: true },
    ])
    expect(run("enum", "a", "not a list")).toEqual([
      { message: '"a" should be one of the predefined values', pointer: "#/x", key: false },
    ])
    expect(run("disallowed", undefined, ["a"])).toEqual([])
    expect(run("casing", undefined, "camelCase")).toEqual([])
    expect(run("casing", "Any", "no-such-casing")).toEqual([])
    expect(run("required", "abc", ["a"])).toEqual([{ message: "a is required", pointer: "#/x", key: true }])
  })

  it("compare a list with `const` item by item", () => {
    expect(run("const", ["a", "b"], "a")).toEqual([{ message: '"b" should be equal "a"', pointer: "#/x/b", key: true }])
    expect(run("minLength", 5, 3)).toEqual([
      { message: "Should have at least 3 characters", pointer: "#/x", key: false },
    ])
  })

  it("take what plugin functions return when it is a list of results", () => {
    const fn = buildAssertCustomFunction(() => "not a list")
    expect(fn([], null, ctx)).toEqual([])
    const listed = buildAssertCustomFunction(() => [{ message: "m" }, 1])
    expect(listed([], null, ctx)).toEqual([{ message: "m" }])
  })

  it("run on the keys of a missing node", () => {
    const location = new Location({ absoluteRef: "" }, "#/")
    const assert = {
      name: "required",
      conditions: ["a"],
      runsOnKeys: true,
      runsOnValues: false,
      fn: asserts["required"] ?? (() => []),
    }
    const node = {
      node: undefined,
      rawNode: undefined,
      location,
      rawLocation: location,
      resolve: () => undefined,
      key: undefined,
    }
    expect(runAssertion(assert, node)).toEqual([{ message: "a is required", location: location.key() }])
  })
})

describe("the schema assertion", () => {
  it("closes objects except allOf branches and composite branches", () => {
    const schema = {
      allOf: [{ properties: { a: {} } }],
      anyOf: [{ properties: { b: {} } }, true],
      properties: { a: {}, b: {} },
    }
    expect(run("schema", { a: 1, b: 2 }, schema)).toEqual([])
    expect(run("schema", { a: 1, c: 2 }, schema)).toEqual([
      { message: "must NOT have unevaluated properties `c`", pointer: "#/x/c", key: true },
    ])
  })

  it("takes boolean schemas and throws for schemas it cannot compile", () => {
    expect(run("schema", 1, true)).toEqual([])
    expect(run("schema", 1, false)).toEqual([{ message: "boolean schema is false", pointer: "#/x", key: false }])
    expect(() => run("schema", 1, "no schema")).toThrow("the 'schema' assertion has an invalid schema")
  })
})

describe("helpers", () => {
  it("compare and order values as JavaScript does", () => {
    expect(compareJs("a", "a")).toBe(0)
    expect(compareJs("b", "a")).toBe(1)
    expect(compareJs([1, 2], "1,2")).toBe(0)
    expect(compareJs({}, "[object Object]")).toBe(0)
    expect(compareJs(null, 0)).toBe(0)
    expect(isOrdered([2, 1], "desc")).toBe(true)
    expect(isOrdered("cba", { direction: "desc" })).toBe(true)
    expect(isOrdered(5, "asc")).toBe(true)
    expect(isOrdered([{ 1: "a" }, { 1: "b" }], { direction: "asc", property: 1 })).toBe(true)
    expect(isOrdered([{ a: "x" }, {}], { direction: "asc", property: "a" })).toBe(false)
    expect(isOrdered([{ a: "x" }], { direction: "asc", property: "a" })).toBe(true)
  })

  it("read members and keys of any value", () => {
    expect(memberOf("abc", "length")).toBe(3)
    expect(memberOf(5, "length")).toBeUndefined()
    expect(keysOf(null)).toEqual([])
    expect(regexFromString("//").source).toBe("(?:)")
    expect(regexFromString("/a/i").flags).toBe("i")
  })

  it("build pointers as Redocly does", () => {
    expect(escapePointerFragment(1)).toBe(1)
    expect(joinPointer("", "a")).toBe("#/a")
    expect(new Location({ absoluteRef: "f" }, "#/").absolutePointer).toBe("f")
    expect(pointerPath("/a/b~1c")).toEqual(["a", "b/c"])
    expect(fileName("")).toBe("")
    expect(fileName("dir/a.yaml")).toBe("a.yaml")
  })

  it("type model kinds as Redocly's types", () => {
    expect(typeOfKind("oas:OAuthFlow", "other")).toBeUndefined()
    expect(typeOfKind("asyncapi:OAuthFlows", undefined)).toBe("SecuritySchemeFlows")
    expect(TYPE_TABLES.oas3_0["XUsePkce"]?.accepts?.(true)).toBe(false)
  })
})

describe("definitions Redocly rejects or compiles without a rule", () => {
  it("rejects a definition without a type or assertions", () => {
    expect(() => redoclyRule({ id: "rule/a", definition: null, versions: ["oas3_1"] })).toThrow(
      "rule/a: 'type' (String) is required",
    )
    expect(() =>
      redoclyRule({ id: "rule/a", definition: { subject: { type: "Info" } }, versions: ["oas3_1"] }),
    ).toThrow("rule/a: 'assertions' (Object) is required")
  })

  it("names the rule by its id, takes an unknown severity as error, ignores a `where` that is no list", () => {
    const { rule } = redoclyRule({
      id: "rule/a",
      definition: { subject: { type: "Info" }, assertions: { defined: true }, where: {}, severity: "hint" },
      versions: ["oas3_1"],
    })
    expect(rule).toMatchObject({ name: "rule/a", code: "rule/a", severity: 0, documentationUrl: null })
  })
})

// A model of hand-made nodes for the walk.
const node = (kind: string, value: unknown, path: JsonPath, parent?: ModelNode): ModelNode => ({
  kind,
  canonical: [],
  family: "asyncapi",
  value,
  key: path.at(-1),
  scope: null,
  path,
  pointer: () => "",
  parent: () => parent,
  get: () => undefined,
})

const env = (root: unknown): WalkEnv => ({
  root,
  bundle: { absoluteRef: "a.yaml" },
  version: "async2",
  writtenRef: () => undefined,
})

describe("the typed walk", () => {
  it("follows local `$ref` chains of the bundle", () => {
    const root = { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: 1, d: { $ref: "#/d" }, e: { $ref: "x.yaml" }, f: [1] }
    expect(resolveIn(env(root), { $ref: "#/a" })).toEqual({ value: 1, path: ["c"] })
    expect(resolveIn(env(root), { $ref: "#/d" })).toBeUndefined()
    expect(resolveIn(env(root), { $ref: "#/e" })).toBeUndefined()
    expect(resolveIn(env(root), { $ref: "#/f/0/x" })).toBeUndefined()
    expect(resolveIn(env(root), { $ref: "#/missing" })).toBeUndefined()
    expect(resolver(env(root))(5)).toEqual({ node: 5 })
    expect(resolver(env(root))({ $ref: "#/missing" })).toEqual({})
    expect(resolver(env(root))({ $ref: "#/a" })).toMatchObject({ node: 1 })
  })

  it("types the members of a node, `$ref` members followed", () => {
    const root = { tags: "none", list: [{ $ref: "#/item" }, { $ref: "#/missing" }], item: { name: "t" } }
    const document = node("asyncapi:Document", root, [])
    const walk = env(root)
    expect(membersAt(walk, document, "X", { kinds: [document.kind], members: [["tags", "*"]] })).toEqual([])
    const items = membersAt(walk, document, "X", { kinds: [document.kind], members: [["list", "*"]] })
    expect(items.map((item) => [item.node, item.location.pointer, item.rawLocation.pointer])).toEqual([
      [{ name: "t" }, "#/item", "#/list/0"],
    ])
    expect(membersAt(walk, document, "X", { kinds: [document.kind] })).toEqual([])
  })

  it("lists ancestors nearest first, nested member types deepest first, untyped kinds left out", () => {
    const schema = { discriminator: { mapping: { x: "a" } } }
    const document = node("asyncapi:Document", { components: { schemas: { s: schema } } }, [])
    const bindings = node("asyncapi:Bindings", {}, ["components", "x"], document)
    const holder = node("asyncapi:Schema", schema, ["components", "schemas", "s"], bindings)
    const ancestors = typedAncestors(
      env(document.value),
      holder,
      [...holder.path, "discriminator", "mapping", "x"],
      true,
    )
    expect(ancestors.map((item) => item.type)).toEqual(["DiscriminatorMapping", "Discriminator", "Schema", "Root"])
  })
})
