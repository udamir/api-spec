import { describe, it } from "vite-plus/test"
import { expectParity } from "../oracle.ts"

const values = [null, true, 0, 1.5, -2, "", "ab", [], [1, "a"], {}, { a: 1 }]

describe("validate", () => {
  it("checks types upfront or in the single type's group", () => {
    expectParity({ type: "string" }, values)
    expectParity({ type: "string", minLength: 1 }, values)
    expectParity({ type: "number", minimum: 0 }, values)
    expectParity({ type: "integer", minimum: 0 }, [1, 1.5, "a", Infinity, -Infinity, -0, Number.NaN])
    expectParity({ type: "array", minItems: 1 }, values)
    expectParity({ type: "object", required: ["a"] }, values)
    expectParity({ type: ["string", "null"], minLength: 1 }, values)
    expectParity({ type: "string", nullable: true, minLength: 1 }, values)
    expectParity({ type: "boolean" }, values)
  })

  it("runs every group with allErrors and the untyped group after a type error in composites", () => {
    expectParity({ type: "string", enum: ["a"], minimum: 3, maxItems: 0, required: ["x"] }, values)
    expectParity(
      {
        anyOf: [
          { type: "string", enum: ["a"] },
          { type: "number", const: 2 },
        ],
      },
      values,
    )
    expectParity({ anyOf: [{ type: "object", not: {} }, { type: "array" }] }, values)
  })

  it("reports false schemas", () => {
    expectParity({ properties: { a: false } }, values)
    expectParity({ anyOf: [false, { type: "string" }] }, values)
    expectParity({ not: false }, values)
  })
})
