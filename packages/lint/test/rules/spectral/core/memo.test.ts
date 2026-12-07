// The core functions that declare a `memoKey` must give the same results relative to `context.path` for every two paths
// with the same key: every result path starts with `context.path`, and such calls differ only by that prefix.

import type { FunctionResult, JsonPath, RuleFunction } from "../../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { spectralContext, toContext } from "../../oracle.ts"
import {
  alphabetical,
  casing,
  defined,
  enumeration,
  falsy,
  length,
  oasSchema,
  or,
  pattern,
  schema,
  truthy,
  xor,
} from "../../../../src/rules/functions.ts"
import { undefined as undefinedFunction } from "../../../../src/rules/functions.ts"
import { unreferencedReusableObject } from "../../../../src/rules/functions.ts"

type Call = readonly [input: unknown, options: unknown]

const nested = { a: { b: [1, "x", { c: null }] } }

const CALLS: readonly (readonly [RuleFunction, readonly Call[]])[] = [
  [
    defined,
    [
      [undefined, null],
      [nested, null],
    ],
  ],
  [
    undefinedFunction,
    [
      [nested, null],
      [undefined, null],
    ],
  ],
  [
    truthy,
    [
      [0, null],
      [nested, null],
    ],
  ],
  [
    falsy,
    [
      [nested, null],
      [[], null],
    ],
  ],
  [
    pattern,
    [
      ["abc", { match: "^x", notMatch: "b" }],
      ["xyz", { match: "/^X/i" }],
    ],
  ],
  [
    casing,
    [
      ["NotCamel", { type: "camel" }],
      ["a-b", { type: "kebab", separator: { char: "/" } }],
    ],
  ],
  [
    enumeration,
    [
      ["z", { values: ["a", 1, null] }],
      [true, { values: [true] }],
    ],
  ],
  [
    length,
    [
      [nested, { max: 0 }],
      ["abc", { min: 5, max: 1 }],
      [[1, 2], { min: 3 }],
    ],
  ],
  [
    or,
    [
      [nested, { properties: ["x", "y"] }],
      [nested, { properties: ["p1", "p2", "p3", "p4", "p5"] }],
    ],
  ],
  [
    xor,
    [
      [{ x: 1, y: 2 }, { properties: ["x", "y"] }],
      [nested, { properties: ["x", "y"] }],
    ],
  ],
  [
    schema,
    [
      [
        nested,
        {
          schema: {
            type: "object",
            required: ["z"],
            properties: { a: { properties: { b: { items: { type: "number" } } } } },
          },
        },
      ],
      [nested, { schema: { type: "object", properties: { a: { $ref: "#/definitions/missing" } } } }],
      [nested, { schema: { type: 5 } }],
      [nested, { schema: { oneOf: [{ required: ["a"] }, { required: ["a"] }] }, allErrors: true }],
      [undefined, { schema: { type: "string" } }],
      [nested, { schema: { type: "object", unevaluatedProperties: false } }],
    ],
  ],
  [
    oasSchema,
    [
      [[1, 2, 1], { schema: { type: "array", uniqueItems: true } }],
      [nested, { schema: { type: "object", required: ["z"], properties: { a: { type: "string" } } } }],
    ],
  ],
]

const run = async (fn: RuleFunction, call: Call, path: JsonPath, resolved: boolean): Promise<FunctionResult[]> => {
  const context = toContext(spectralContext({ path, rule: { resolved } }))
  return [...((await fn(call[0], call[1], context)) ?? [])]
}

const relative = (results: readonly FunctionResult[], prefix: JsonPath): FunctionResult[] =>
  results.map((result) => {
    if (result.path === undefined) return result
    expect(result.path.slice(0, prefix.length)).toEqual(prefix)
    return { ...result, path: result.path.slice(prefix.length) }
  })

const PATHS: readonly JsonPath[] = [[], ["deep", 0, "x"], ["other", "x"], ["y"], [3]]

/** Results relative to the call path, by memo key: every key must map to one outcome. */
const outcomes = async (fn: RuleFunction, call: Call, resolved: boolean): Promise<Map<string, FunctionResult[][]>> => {
  const byKey = new Map<string, FunctionResult[][]>()
  for (const path of PATHS) {
    const key = fn.memoKey?.(path) ?? "none"
    byKey.set(key, [...(byKey.get(key) ?? []), relative(await run(fn, call, path, resolved), path)])
  }
  return byKey
}

describe("memoizable core functions", () => {
  it.each(CALLS.map(([fn, calls]) => [fn.name, fn, calls] as const))(
    "%s gives the same relative results for paths with the same memo key",
    async (_name, fn, calls) => {
      expect(fn.memoKey).toBeTypeOf("function")
      let reported = 0
      for (const call of calls) {
        for (const resolved of [true, false]) {
          for (const results of (await outcomes(fn, call, resolved)).values()) {
            for (const other of results) expect(other).toEqual(results[0])
            reported += results.length
          }
        }
      }
      expect(reported).toBeGreaterThan(0)
    },
  )

  it("keys path-independent functions by nothing and schema by the last segment", () => {
    for (const fn of [truthy, pattern, or])
      expect(new Set(PATHS.map((path) => fn.memoKey?.(path)))).toEqual(new Set([""]))
    for (const fn of [schema, oasSchema])
      expect(PATHS.map((path) => fn.memoKey?.(path))).toEqual(["", "/x", "/x", "/y", "/3"])
  })

  it("is not declared by path-dependent functions", () => {
    expect(alphabetical.memoKey).toBeUndefined()
    expect(unreferencedReusableObject.memoKey).toBeUndefined()
  })
})
