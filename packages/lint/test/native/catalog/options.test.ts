import { describe, expect, it } from "vite-plus/test"
import {
  checkDeclarations,
  checkNames,
  checkTypes,
  defaultsOf,
  resolveOptions,
} from "../../../src/native/catalog/options.ts"
import type { OptionDeclarations } from "../../../src/native/catalog/types.ts"

const DECLARED: OptionDeclarations = {
  strict: { type: "boolean", default: false, summary: "Strict" },
  casing: { type: "string", default: "kebab", summary: "Case style", values: ["kebab", "camel"] },
  kinds: { type: "string-list", default: [], summary: "Kinds", values: ["type", "field"] },
  max: { type: "integer", default: 3, summary: "Limit" },
  ratio: { type: "number", default: 0.5, summary: "Ratio" },
  name: { type: "string", default: "", summary: "Any name" },
}

describe("checkNames and checkTypes", () => {
  it("check given options against defaults", () => {
    expect(() => checkNames("a-b", { x: 1 }, { x: 2 })).not.toThrow()
    expect(() => checkNames("a-b", { x: 1 }, { y: 2 })).toThrow('"a-b" options: "y" is not an option of this rule')
    expect(() => checkTypes("a-b", { x: 1, n: null }, { x: 2, n: "any", y: 1 })).not.toThrow()
    expect(() => checkTypes("a-b", { x: 1 }, { x: "2" })).toThrow('"a-b" options: "x" must be a number')
    expect(() => checkTypes("a-b", { x: [] }, { x: {} })).toThrow('"x" must be an array')
    expect(() => checkTypes("a-b", { x: {} }, { x: [] })).toThrow('"x" must be an object')
  })
})

describe("declarations", () => {
  it("accept valid declarations and report broken ones", () => {
    expect(checkDeclarations(DECLARED)).toEqual([])
    expect(checkDeclarations(undefined)).toEqual([])
    expect(
      checkDeclarations({
        Bad: { type: "boolean", default: true, summary: " " },
        list: { type: "number", default: 1, summary: "n", values: ["a"] },
        mode: { type: "string", default: "x", summary: "m", values: ["a"] },
        count: { type: "integer", default: 1.5, summary: "c" },
      }),
    ).toEqual([
      'option "Bad" is not camelCase',
      'option "Bad" has no summary',
      'boolean option "Bad" does not default to false',
      'option "list" lists values but is not a string or string-list option',
      'the default of "mode" does not allow "x"; allowed: "a"',
      'the default of "count" must be an integer',
    ])
  })

  it("give the defaults and resolve given options over them", () => {
    expect(defaultsOf(undefined)).toEqual({})
    expect(resolveOptions("a-b", DECLARED, undefined)).toEqual(defaultsOf(DECLARED))
    expect(resolveOptions("a-b", DECLARED, { casing: "camel", kinds: ["type"] })).toMatchObject({
      casing: "camel",
      kinds: ["type"],
      strict: false,
    })
    expect(() => resolveOptions("a-b", DECLARED, "x")).toThrow('"a-b" options: must be an object')
    expect(() => resolveOptions("a-b", undefined, { x: 1 })).toThrow('"x" is not an option of this rule')
    expect(() => resolveOptions("a-b", DECLARED, { kinds: ["enum"] })).toThrow(
      '"a-b" options: "kinds" does not allow "enum"; allowed: "type", "field"',
    )
    expect(() => resolveOptions("a-b", DECLARED, { kinds: "type" })).toThrow('"kinds" must be an array of strings')
    expect(() => resolveOptions("a-b", DECLARED, { ratio: Number.NaN })).toThrow('"ratio" must be a number')
    expect(() => resolveOptions("a-b", DECLARED, { strict: 1 })).toThrow('"strict" must be a boolean')
    expect(resolveOptions("a-b", DECLARED, { name: "x", max: 2, ratio: 1 })).toMatchObject({ name: "x", max: 2 })
  })
})
