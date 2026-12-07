// The core functions against @stoplight/spectral-functions 1.11.1: the same results (message, path) or the same
// thrown errors for the same input, options and context. Inputs follow spectral-functions' own tests plus edge cases.

import { describe, expect, it } from "vite-plus/test"
import { compare, type CaseContext } from "../../oracle.ts"
import { CASING_TYPES } from "../../../../src/rules/spectral/core/option-schemas.ts"

type Case = readonly [input: unknown, options?: unknown, context?: CaseContext]

const check = async (name: string, cases: readonly Case[]): Promise<number> => {
  let withResults = 0
  for (const entry of cases) {
    const [input, options, context = {}] = entry.length > 1 ? entry : [entry[0], null]
    const { expected, actual } = await compare(name, input, options, context)
    expect({ name, input, options, actual }).toEqual({ name, input, options, actual: expected })
    if (expected !== "[]") withResults++
  }
  return withResults
}

const reversed = <T extends object>(value: T): T =>
  new Proxy(value, { ownKeys: (target) => Reflect.ownKeys(target).toReversed() })

describe("simple functions", () => {
  const values = [undefined, null, false, true, 0, 1, "", "a", [], {}, Number.NaN]
  it.each(["defined", "undefined", "truthy", "falsy"])("%s", async (name) => {
    expect(
      await check(
        name,
        values.map((value) => [value] as const),
      ),
    ).toBeGreaterThan(0)
    expect(
      await check(name, [
        ["a", {}],
        ["a", undefined],
      ]),
    ).toBe(2)
  })
})

describe("alphabetical", () => {
  it("sorts arrays and object keys like Spectral", async () => {
    const cases: Case[] = [
      [false],
      [["a"]],
      [{ a: 1, b: 2 }],
      [{ b: 1, a: 2 }, null, { path: ["x"] }],
      [{ b: 1, a: 2 }, null, { path: ["x"], trapAccess: reversed }],
      [["b", "a"]],
      [["a", "ab"]],
      [[10, 1]],
      [["10", "9"]],
      [["a", 1, "b"]],
      [[1, "a", 0]],
      [[{ a: "10" }, { b: "1" }]],
      [[false, "a", null]],
      [[{ a: "10" }, { a: "1" }], { keyedBy: "a" }],
      [[{ a: "1" }, { a: "2" }, { a: "2" }], { keyedBy: "a" }],
      [[100, 1], { keyedBy: "a" }],
      [[["x"], ["y"]], { keyedBy: "length" }],
      [[{ a: true }, { a: 1 }], { keyedBy: "a" }],
      [["é", "e", "f"]],
      [[]],
      [{ a: 1 }, 1],
      [{ a: 1 }, { keyedBy: 2, extra: true }],
    ]
    expect(await check("alphabetical", cases)).toBeGreaterThan(5)
  })
})

describe("casing", () => {
  const inputs = ["foo", "fooBar", "FooBar", "foo-bar", "FOO-BAR", "foo_bar", "FOO_BAR", "foo1", "1foo", "", "f", "/"]
  it.each(CASING_TYPES)("%s", async (type) => {
    const cases: Case[] = inputs.flatMap((input): Case[] => [
      [input, { type }],
      [input, { type, disallowDigits: true }],
      [input, { type, separator: { char: "/" } }],
      [`/${input}`, { type, separator: { char: "/", allowLeading: true } }],
      [`${input}.${input}`, { type, separator: { char: ".", allowLeading: false } }],
    ])
    expect(await check("casing", [...cases, [1, { type }]])).toBeGreaterThan(0)
  })

  it("validates options", async () => {
    const cases: Case[] = [
      ["a"],
      ["a", {}],
      ["a", { type: "foo" }],
      ["a", { type: 1, disallowDigits: "no", separator: { char: "ab", x: 1 }, y: 2 }],
      ["a", { type: "camel", separator: {} }],
      ["a", "camel"],
      ["/", { type: "camel", separator: { char: "/", allowLeading: true } }],
    ]
    await check("casing", cases)
    const shared = { type: "kebab" }
    expect(
      await check("casing", [
        ["a-b", shared],
        ["aB", shared],
      ]),
    ).toBe(1)
  })
})

describe("enumeration, length, pattern, or, xor", () => {
  it("enumeration", async () => {
    const cases: Case[] = [
      ["x", { values: ["x", "y", "z"] }],
      ["x", { values: ["y", "z", 1, null, true] }],
      [{}, { values: ["test"] }],
      ["a", { values: [{}] }],
      ["a", { values: "a" }],
      ["a", {}],
    ]
    expect(await check("enumeration", cases)).toBeGreaterThan(0)
  })

  it("length", async () => {
    const plain = Object.create(Object.create(null)) as object
    const cases: Case[] = [
      ["foo", { max: 2 }],
      [[1, 2, 3], { min: 4 }],
      [
        { a: 1, b: 2, c: 3 },
        { min: 3, max: 3 },
      ],
      [4, { min: 5, max: 1 }],
      [plain, { min: 1 }],
      [true, { min: 1 }],
      ["foo", {}],
      ["foo", { min: "1", max: Number.POSITIVE_INFINITY, z: 1 }],
      ["foo", { min: undefined }],
    ]
    expect(await check("length", cases)).toBeGreaterThan(0)
  })

  it("pattern", async () => {
    const cases: Case[] = [
      ["abc", { match: "[abc]+" }],
      ["abc", { match: "/[abc]+/" }],
      ["aBc", { match: "/[abc]+/im" }],
      ["abc", { match: "/[abc]+/gi" }],
      ["abc", { match: "/[abc]+/gi" }],
      ["def", { notMatch: "/[abc]+/i" }],
      ["abc", { notMatch: "b" }],
      ["xyz", { match: "^a", notMatch: "y" }],
      ["def", { match: /[def]+/, notMatch: /[abc]+/ }],
      ["abc", { match: /x/u }],
      ["abc", { match: undefined }],
      [1, { match: "a" }],
      ["a", {}],
      ["a", { match: 1, notMatch: {} }],
    ]
    expect(await check("pattern", cases)).toBeGreaterThan(0)
  })

  it.each(["or", "xor"])("%s", async (name) => {
    const cases: Case[] = [
      [{ a: 1 }, { properties: ["a", "b"] }],
      [{ c: 1 }, { properties: ["a", "b"] }],
      [{ a: 1, b: 2 }, { properties: ["a", "b"] }],
      [{ a: 1, b: 2, c: 3 }, { properties: ["a", "b", "c"] }],
      [{}, { properties: ["a", "b", "c", "d"] }],
      [{}, { properties: ["a", "b", "c", "d", "e", "f"] }],
      ["a", { properties: ["a", "b"] }],
      [{}, { properties: ["a"] }],
      [{}, { properties: "a", x: 1 }],
    ]
    expect(await check(name, cases)).toBeGreaterThan(0)
  })
})

describe("unreferencedReusableObject", () => {
  const data = { definitions: { a: {}, b: {}, "c/d": {}, "e%20": {} } }
  it("reports objects the graph does not reach", async () => {
    const cases: Case[] = [
      [data.definitions, { reusableObjectsLocation: "#/definitions" }, { data, graph: ["#/definitions/a"] }],
      [
        data.definitions,
        { reusableObjectsLocation: "#/definitions" },
        { data, graph: ["#/definitions/c~1d", "#/definitions/e%2520"] },
      ],
      [data.definitions, { reusableObjectsLocation: "#/definitions" }, { data, graph: [], source: "/a.yaml" }],
      [data.definitions, { reusableObjectsLocation: "#/definitions" }, { data, graph: ["#/definitions/%E0%A4%A"] }],
      [data.definitions, { reusableObjectsLocation: "#/definitions" }, { data, graph: null }],
      [data.definitions, { reusableObjectsLocation: "#/definitions" }, { data, graph: [], source: "x#y" }],
      [data.definitions, {}, { data, graph: [] }],
      [data.definitions, { reusableObjectsLocation: "definitions" }, { data, graph: [] }],
      [data.definitions, { reusableObjectsLocation: 1 }, { data, graph: [] }],
      ["a", { reusableObjectsLocation: "#" }, { data, graph: [] }],
    ]
    expect(await check("unreferencedReusableObject", cases)).toBeGreaterThan(0)
  })
})
