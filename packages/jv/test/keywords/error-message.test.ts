// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
// ajv-errors' errorMessage, interpreted natively, against Ajv with ajv-errors (Spectral's allErrors instances).

import { describe, expect, it } from "vite-plus/test"
import { expectParity } from "../oracle.ts"
import { prepareErrorMessage } from "../../src/compile/prepare/error-message.ts"

const values = [{}, { a: 1 }, { a: "x", b: 2 }, { b: [1, "x"] }, [1, "a"], ["x", 2, 3], "s", 5, null]

describe("errorMessage", () => {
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

  it("reports the compile errors of values its meta-schema rejects, where the schema is", () => {
    for (const value of [1, { properties: "x" }, { items: [1] }, { minimum: {} }, { required: [] }, [], null]) {
      expect(prepareErrorMessage(value)).toBeNull()
      expectParity({ type: "string", errorMessage: value }, ["s", 1])
      expectParity({ properties: { "a/b": { items: { errorMessage: value } } }, required: ["x"] }, [{}, { "a/b": [1] }])
    }
    expect(prepareErrorMessage({ items: "x" })).toBeNull()
    expect(prepareErrorMessage({ required: { a: 1 } })).toBeNull()
    expectParity({ $ref: "#/definitions/d", definitions: { d: { errorMessage: { x: [] } } } }, [1])
  })

  it("interpolates templates: absolute, relative and key pointers, in Ajv's order of compile errors", () => {
    expect(prepareErrorMessage("${0} is wrong")?.templates).toHaveLength(1)
    const data = [{ a: 1, b: [2, "x"] }, { a: "s" }, { a: null, b: [] }, [1, "x"], 5]
    expectParity({ type: "string", errorMessage: "${0} at ${/a} and ${/b/1} of ${/}" }, data)
    expectParity({ type: "string", errorMessage: "${0}" }, data)
    expectParity({ type: "string", errorMessage: "${/zz}" }, data)
    expectParity({ type: "string", errorMessage: '"quoted" \u2028 ${0}' }, data)
    expectParity({ items: { type: "string", errorMessage: { type: "item ${0#} of ${1}" } } }, data)
    expectParity({ properties: { b: { items: { errorMessage: { _: "${2/a} ${1#} ${0#}", type: "t" } } } } }, data)
    expectParity({ propertyNames: { maxLength: 0, errorMessage: "${0#} ${0} ${1}" } }, data)
    expectParity(
      {
        errorMessage: { required: { a: "no ${/a}" }, properties: { b: "${0/b}" } },
        required: ["a"],
        properties: { b: { type: "string" } },
      },
      data,
    )
    expectParity({ items: [{ type: "string" }], errorMessage: { items: ["first ${0/0}"] } }, data)
    for (const message of ["${0#}", "${1}", "${2#}", "${bad}", "${/a~2}", "x ${0} ${3}"])
      expectParity({ type: "string", errorMessage: message }, data)
    expectParity({ not: { errorMessage: "${3}" } }, data)
    expectParity({ if: { errorMessage: "${3}" }, then: true, else: { errorMessage: "${3}" } }, data)
    expectParity({ errorMessage: { type: "${0#}", properties: { a: "${9}" } }, type: "object" }, data)
  })
})
