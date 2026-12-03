// ajv-errors' errorMessage, interpreted natively, against Ajv with ajv-errors (Spectral's allErrors instances).

import { beforeAll, describe, expect, it } from "vite-plus/test"
import { expectParity } from "../test/oracle.ts"
import { prepareErrorMessage } from "./error-message.ts"
import { loadFallback, SchemaValidator } from "./index.ts"

const values = [{}, { a: 1 }, { a: "x", b: 2 }, { b: [1, "x"] }, [1, "a"], ["x", 2, 3], "s", 5, null]

describe("errorMessage", () => {
  beforeAll(async () => {
    expect(await loadFallback()).toBe(true)
  })

  it("replaces errors by keyword, by keyword and property, by child, and all others", () => {
    expectParity({ type: "object", required: ["a"], errorMessage: "not an object with a" }, values)
    expectParity(
      {
        type: "object",
        required: ["a", "b"],
        properties: { a: { type: "string" }, b: { type: "array", items: { type: "number" } } },
        dependencies: { a: ["b"] },
        errorMessage: {
          type: "object expected",
          required: { a: "a is needed", b: "b too" },
          dependencies: { a: "a needs b" },
          properties: { a: "a is text", b: "b is numbers" },
          _: "something else",
        },
      },
      values,
    )
    expectParity(
      { items: [{ type: "string" }, { type: "number" }], errorMessage: { items: ["text", "number"] } },
      values,
    )
    expectParity(
      {
        properties: { a: { type: "string", errorMessage: "inner" } },
        additionalProperties: { type: "string" },
        errorMessage: { properties: { a: "outer a", null: "null child" }, additionalProperties: "no more" },
      },
      values,
    )
    expectParity(
      { anyOf: [{ type: "string" }, { type: "number", errorMessage: "" }], errorMessage: { anyOf: "one" } },
      values,
    )
  })

  it("takes errors by data path where the path is built from run-time keys", () => {
    expectParity(
      {
        additionalProperties: {
          properties: { a: { type: "string" } },
          errorMessage: { properties: { a: "a is text", b: "b" }, _: "bad" },
        },
      },
      [{ x: { a: 1 } }, { "": { a: 1 } }, { x: 1 }],
    )
    expectParity({ items: { errorMessage: { properties: { a: "child" } }, properties: { a: { type: "string" } } } }, [
      [{ a: 1 }],
      [1],
    ])
    expectParity(
      {
        $defs: { d: { $ref: "#/$defs/e", properties: { a: { type: "string" } } }, e: { minProperties: 3 } },
        properties: { p: { $ref: "#/$defs/d", errorMessage: { properties: { a: "a" }, _: "p" } } },
      },
      [{ p: { a: 1 } }],
    )
  })

  it("counts a subschema as valid when errorMessage left its error count unchanged", () => {
    expectParity({ oneOf: [{ const: "a" }, { const: "a", errorMessage: { properties: { null: "m1" } } }] }, [{}, []])
    expectParity({ anyOf: [{ const: 1 }, { errorMessage: { properties: { null: "x" } }, type: "array" }] }, [{}, "s"])
  })

  it("leaves templates and values its meta-schema rejects to Ajv", () => {
    for (const value of ["${0} is wrong", 1, { properties: "x" }, { items: [1] }, { minimum: {} }, { required: [] }]) {
      expect(prepareErrorMessage(value)).toBeNull()
      expectParity({ type: "string", errorMessage: value }, ["s", 1])
    }
    expect(prepareErrorMessage({ properties: { a: "${0}" } })).toBeNull()
    expect(prepareErrorMessage({ items: "x" })).toBeNull()
    expect(prepareErrorMessage({ _: "${0}" })).toBeNull()
    expect(new SchemaValidator().prepare({ errorMessage: "${0}" }, { allErrors: true }).declined).toBe("errorMessage")
  })
})
