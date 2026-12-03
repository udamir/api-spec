// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
import { describe, it } from "vite-plus/test"
import { expectParity } from "../test/oracle.ts"

const values = [null, true, 0, 2, "a", "b", "ab", [], [1], {}, { a: 1 }, { a: "x", b: 2 }]

describe("untyped keywords", () => {
  it("compares const and enum values with deep equality", () => {
    expectParity({ const: { a: 1 } }, values)
    expectParity({ const: "a" }, values)
    expectParity({ enum: ["a", 2, null, { a: 1 }, [1]] }, values)
  })

  it("validates not without errors and resets the scope", () => {
    expectParity({ not: { type: "string" } }, values)
    expectParity({ not: {} }, values)
    expectParity({ not: { required: ["a"] }, type: "object" }, values)
  })

  it("validates anyOf, oneOf and allOf with Ajv's short-circuits", () => {
    expectParity({ anyOf: [{ type: "string" }, { type: "number" }] }, values)
    expectParity({ anyOf: [{ type: "string" }, {}] }, values)
    expectParity({ anyOf: [{ minLength: 2 }, { type: "number", minimum: 1 }] }, values)
    expectParity({ oneOf: [{ type: "string" }, { minLength: 2 }, { type: "number" }] }, values)
    expectParity({ oneOf: [{}, { type: "string" }, true] }, values)
    expectParity({ oneOf: [{ type: "null" }, { type: "boolean" }] }, values)
    expectParity({ allOf: [{ type: "string" }, {}, { minLength: 2 }] }, values)
    expectParity({ allOf: [{ type: "object", required: ["a"] }, { properties: { a: { type: "string" } } }] }, values)
  })

  it("validates if/then/else and reports if only when the clause did not end the function", () => {
    expectParity({ if: { type: "string" }, then: { minLength: 2 }, else: { type: "number" } }, values)
    expectParity({ if: { type: "string" }, then: { anyOf: [{ minLength: 2 }, { const: "b" }] } }, values)
    expectParity({ if: { type: "string" }, else: { oneOf: [{ type: "number" }, { minimum: 1 }] } }, values)
    expectParity({ if: { type: "string" } }, values)
    expectParity({ if: { type: "string" }, then: {}, else: true }, values)
    expectParity({ then: { type: "string" }, else: { type: "number" } }, values)
    expectParity({ if: {}, then: { oneOf: [{ type: "string" }] } }, values)
  })

  it("keeps errors of composite branches", () => {
    expectParity({ anyOf: [{ if: { type: "string" }, then: { minLength: 3 } }, { type: "number" }] }, values)
    expectParity({ oneOf: [{ propertyNames: { maxLength: 0 } }, { type: "string" }] }, values)
  })
})

describe("error passes through passing composites", () => {
  it("keeps the errors of the failing keyword only", () => {
    expectParity({ oneOf: [{ type: "string" }], minLength: 2 }, ["a", "ab"])
    expectParity({ contains: { type: "number" }, maxItems: 0 }, [[1], []])
    expectParity(
      { prefixItems: [{}], unevaluatedItems: { type: "string" } },
      [
        [1, 2, 3],
        [1, "a"],
      ],
      ["draft2020-12"],
    )
    expectParity({ allOf: [false], unevaluatedProperties: false }, [{ a: 1 }], ["draft2020-12"])
    expectParity({ allOf: [{ type: "object" }], unevaluatedItems: false }, [[1]], ["draft2020-12"])
  })
})
