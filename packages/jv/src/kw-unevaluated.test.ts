// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
import { beforeAll, describe, expect, it } from "vite-plus/test"
import { loadFallback } from "./index.ts"
import { expectParity } from "../test/oracle.ts"

const MODERN = ["draft2019-09", "draft2020-12"] as const
const objects = [{}, { a: 1 }, { a: 1, b: 2 }, { x1: 1, c: "s" }, { c: 1 }]
const arrays = [[], [1], [1, "a"], [1, "a", true], [true, true]]

describe("unevaluatedProperties and unevaluatedItems", () => {
  beforeAll(async () => {
    expect(await loadFallback()).toBe(true)
  })

  it("sees statically evaluated properties", () => {
    expectParity({ properties: { a: {} }, unevaluatedProperties: false }, objects, MODERN)
    expectParity(
      {
        allOf: [{ properties: { a: {} } }],
        patternProperties: { "^x": {} },
        unevaluatedProperties: { type: "string" },
      },
      objects,
      MODERN,
    )
    expectParity({ allOf: [{ additionalProperties: true }], unevaluatedProperties: false }, objects, MODERN)
    expectParity({ allOf: [{ unevaluatedProperties: true }], unevaluatedProperties: false }, objects, MODERN)
    expectParity(
      { $ref: "#/$defs/a", $defs: { a: { properties: { a: {} } } }, unevaluatedProperties: false },
      objects,
      MODERN,
    )
    expectParity({ unevaluatedProperties: {} }, objects, MODERN)
  })

  it("sees statically evaluated items", () => {
    expectParity({ items: [{}], unevaluatedItems: false }, arrays, ["draft2019-09"])
    expectParity({ prefixItems: [{}, {}], unevaluatedItems: { type: "boolean" } }, arrays, ["draft2020-12"])
    expectParity({ allOf: [{ prefixItems: [{}] }, { prefixItems: [{}, {}] }], unevaluatedItems: false }, arrays, [
      "draft2020-12",
    ])
    expectParity({ allOf: [{ items: {} }], unevaluatedItems: false }, arrays, MODERN)
    expectParity({ allOf: [{ contains: { type: "number" } }], unevaluatedItems: false }, arrays, MODERN)
    expectParity({ allOf: [{ unevaluatedItems: true }], unevaluatedItems: false }, arrays, MODERN)
    expectParity({ unevaluatedItems: {} }, arrays, MODERN)
  })

  it("hands run-time evaluation to the Ajv fallback", () => {
    expectParity(
      { anyOf: [{ properties: { a: {} } }, { properties: { b: {} } }], unevaluatedProperties: false },
      objects,
      MODERN,
    )
    expectParity(
      { if: { properties: { a: {} } }, then: { properties: { b: {} } }, unevaluatedProperties: false },
      objects,
      MODERN,
    )
    expectParity({ oneOf: [{ prefixItems: [{}] }], unevaluatedItems: false }, arrays, ["draft2020-12"])
  })

  it("does not compile an unevaluated schema Ajv skips", () => {
    expectParity({ additionalProperties: true, unevaluatedProperties: { pattern: "(" } }, objects, MODERN)
    expectParity({ items: {}, unevaluatedItems: { pattern: "(" } }, arrays, MODERN)
    expectParity({ allOf: [{ additionalProperties: {} }], unevaluatedProperties: { pattern: "(" } }, objects, MODERN)
    expectParity(
      { if: { additionalProperties: {} }, else: {}, unevaluatedProperties: { pattern: "(" } },
      objects,
      MODERN,
    )
    expectParity({ if: { additionalProperties: {} }, unevaluatedProperties: { pattern: "(" } }, objects, MODERN)
    const diamond = { allOf: [{ $ref: "#/$defs/a" }, { $ref: "#/$defs/a" }], $defs: { a: { type: "object" } } }
    expectParity({ ...diamond, unevaluatedProperties: { pattern: "(" } }, objects, MODERN)
  })
})
