import { describe, expect, it } from "vite-plus/test"
import { filterPosition } from "../../src/convert/filters.ts"

const TRUTHY = { not: { enum: [false, 0, "", null] } }

describe("certified filters as positions", () => {
  it("reads member tests on @ as a schema of the node", () => {
    expect(filterPosition("@.deprecated")).toEqual({
      name: undefined,
      schema: { type: "object", required: ["deprecated"], properties: { deprecated: TRUTHY } },
    })
    expect(filterPosition("?(@['x-a'].b)")?.schema).toEqual({
      type: "object",
      required: ["x-a"],
      properties: { "x-a": { type: "object", required: ["b"], properties: { b: TRUTHY } } },
    })
    // a member of null throws: a negated test is false on null
    expect(filterPosition("!@['x-a']")?.schema).toEqual({
      allOf: [{ not: { type: "null" } }, { not: { type: "object", required: ["x-a"], properties: { "x-a": TRUTHY } } }],
    })
    expect(filterPosition('@["in"] === "query" && @.required !== true')?.schema).toEqual({
      allOf: [
        { type: "object", required: ["in"], properties: { in: { const: "query" } } },
        {
          allOf: [
            { not: { type: "null" } },
            { not: { type: "object", required: ["required"], properties: { required: { const: true } } } },
          ],
        },
      ],
    })
    expect(filterPosition("@.a === -1.5 && @.b === null && @.c === false")?.schema).toMatchObject({
      allOf: [
        { properties: { a: { const: -1.5 } } },
        { properties: { b: { const: null } } },
        { properties: { c: { const: false } } },
      ],
    })
  })

  it("reads @ alone as the node's truthiness", () => {
    expect(filterPosition("@ && @.type === 'string'")?.schema).toEqual({
      allOf: [
        { not: { enum: [false, 0, "", null] } },
        { type: "object", required: ["type"], properties: { type: { const: "string" } } },
      ],
    })
    expect(filterPosition("!@")?.schema).toEqual({ enum: [false, 0, "", null] })
  })

  it("names the position by @property", () => {
    expect(filterPosition("@property === 'get'")).toEqual({ name: "get", schema: undefined })
    expect(filterPosition("@property === 'get' && @.tags")?.name).toBe("get")
  })

  it("keeps on the fallback route what JavaScript reads its own way", () => {
    for (const source of [
      "@.length",
      "@.toString",
      "@[0]",
      "@.a == 1",
      "@.a > 1",
      "@.a || @.b",
      "(@.a)",
      "@.a === b",
      "@.a === 'x\\'y'",
      "@property === 0",
      "@property === '0'",
      "@property !== 'get'",
      "@property === 'get' && @property === 'put'",
      "@.a = 1",
      "@.x.",
      "@path === 'a'",
      "!@.a.b",
      "@.a.b !== 1",
      "a",
      "x === 1",
      "@ === 1",
    ])
      expect(filterPosition(source), source).toBeUndefined()
  })
})
