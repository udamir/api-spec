// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
import { describe, expect, it } from "vite-plus/test"
import { Compiler } from "./compiler.ts"
import { VOCAB_2020 } from "./constants.ts"
import { declinedKeyword } from "./decline.ts"
import { Resources } from "./resources.ts"

const declined = (schema: object, errorMessages = false): string | null => {
  const compiler = new Compiler(new Resources(schema, { idKey: "$id", cuts: false }), {
    vocab: VOCAB_2020,
    applyRefSiblings: true,
  })
  return declinedKeyword(compiler, compiler.node(schema), errorMessages)
}

describe("declinedKeyword", () => {
  it("interprets statically evaluated unevaluated keywords", () => {
    expect(declined({ properties: { a: {} }, unevaluatedProperties: false })).toBeNull()
    expect(declined({ allOf: [{ properties: { a: {} } }, true, false], unevaluatedProperties: false })).toBeNull()
    expect(declined({ if: { type: "string" }, unevaluatedProperties: false })).toBeNull()
    expect(declined({ dependencies: { a: ["b"] }, unevaluatedProperties: false })).toBeNull()
    expect(declined({ $ref: "#/$defs/a", $defs: { a: { properties: { a: {} } } }, unevaluatedItems: false })).toBeNull()
    expect(
      declined({
        $ref: "#/$defs/a",
        $defs: { a: { $ref: "#/$defs/b" }, b: { type: "object" } },
        unevaluatedItems: false,
      }),
    ).toBeNull()
    expect(
      declined({ allOf: [{ $ref: "#/$defs/a" }], $defs: { a: { properties: {} } }, unevaluatedProperties: false }),
    ).toBeNull()
  })

  it("declines run-time evaluation", () => {
    expect(declined({ anyOf: [{}], unevaluatedProperties: false })).toBe("unevaluatedProperties")
    expect(declined({ oneOf: [{}], unevaluatedItems: false })).toBe("unevaluatedItems")
    expect(declined({ if: {}, then: {}, unevaluatedProperties: false })).toBe("unevaluatedProperties")
    expect(declined({ if: {}, else: {}, unevaluatedProperties: false })).toBe("unevaluatedProperties")
    expect(declined({ $dynamicRef: "#a", unevaluatedProperties: false })).toBe("unevaluatedProperties")
    expect(declined({ dependencies: { a: {} }, unevaluatedProperties: false })).toBe("unevaluatedProperties")
    expect(declined({ dependentSchemas: { a: {} }, unevaluatedProperties: false })).toBe("unevaluatedProperties")
    expect(declined({ dependentSchemas: {}, unevaluatedProperties: false })).toBeNull()
    const called = {
      $ref: "#/$defs/a",
      $defs: { a: { $ref: "#/$defs/b", patternProperties: { x: {} } }, b: {} },
      unevaluatedProperties: false,
    }
    expect(declined(called)).toBe("unevaluatedProperties")
    const calledPlain = {
      $ref: "#/$defs/a",
      $defs: { a: { $ref: "#/$defs/b", type: "object" }, b: { required: [] } },
      unevaluatedProperties: false,
    }
    expect(declined(calledPlain)).toBeNull()
    expect(
      declined({
        allOf: [{ $ref: "#/$defs/a" }, { $ref: "#/$defs/a" }],
        $defs: { a: {} },
        unevaluatedProperties: false,
      }),
    ).toBe("unevaluatedProperties")
  })

  it("finds declined keywords anywhere below the root", () => {
    const deep = { properties: { a: { items: [{ anyOf: [{}], unevaluatedProperties: false }] } } }
    expect(declined(deep)).toBeNull()
    expect(declined({ properties: { a: { not: { anyOf: [{}], unevaluatedProperties: false } } } })).toBe(
      "unevaluatedProperties",
    )
    expect(declined({ prefixItems: [{ type: "string", errorMessage: "x" }] }, true)).toBe("errorMessage")
    expect(declined({ prefixItems: [{ type: "string", errorMessage: "x" }] }, false)).toBeNull()
    expect(declined({ dependentSchemas: { a: { contains: { type: "string", errorMessage: "x" } } } }, true)).toBe(
      "errorMessage",
    )
    expect(declined({ $ref: "#", properties: { a: { $ref: "#" } } })).toBeNull()
  })
})
