// oxlint-disable unicorn/no-thenable -- JSON Schema has a "then" keyword
import { describe, expect, it } from "vite-plus/test"
import { expectParity } from "../oracle.ts"
import { DocumentValidator } from "../../src/document/validator.ts"

const values = [1, "a", [1], { a: 1 }]

describe("compile issues", () => {
  it("reports what Ajv throws while compiling", () => {
    expectParity({ type: "nope" }, values)
    expectParity({ type: [] }, values)
    expectParity({ type: "" }, values)
    expectParity({ type: "null", nullable: false }, values)
    expectParity({ nullable: true }, values)
    expectParity({ type: "string", nullable: "yes" }, values)
    expectParity({ enum: [] }, values)
    expectParity({ pattern: "(" }, values)
    expectParity({ patternProperties: { "(": {} } }, values)
    expectParity({ patternProperties: { "(": { type: "string" } }, additionalProperties: false }, values)
    expectParity({ patternProperties: { "(": true } }, values)
    expectParity({ id: "x", type: "string" }, values)
    expectParity({ exclusiveMaximum: true }, values, ["draft4"])
    expectParity({ exclusiveMinimum: true }, values, ["draft4"])
    expectParity({ formatMaximum: "2020-01-01" }, values)
    expectParity({ format: "email", formatMaximum: "a" }, values)
    expectParity({ format: "int32", formatMinimum: "1" }, values)
    expectParity({ $dynamicRef: "other.json#a" }, values, ["draft2020-12"])
    expectParity({ $recursiveRef: "x" }, values, ["draft2019-09"])
    expectParity({ items: [] }, values, ["draft2020-12"])
  })

  it("descends where Ajv compiles subschemas", () => {
    const bad = { pattern: "(" }
    expectParity({ not: bad }, values)
    expectParity({ anyOf: [bad] }, values)
    expectParity({ anyOf: [{}, bad] }, values)
    expectParity({ oneOf: [bad] }, values)
    expectParity({ allOf: [bad] }, values)
    expectParity({ if: bad, then: {} }, values)
    expectParity({ if: {}, then: bad }, values)
    expectParity({ if: {}, else: bad }, values)
    expectParity({ if: bad }, values)
    expectParity({ items: bad }, values)
    expectParity({ items: [bad] }, values, ["draft7"])
    expectParity({ items: [{}], additionalItems: bad }, values, ["draft7"])
    expectParity({ items: [{}], additionalItems: false }, values, ["draft7"])
    expectParity({ prefixItems: [bad] }, values, ["draft2020-12"])
    expectParity({ prefixItems: [{}], items: bad }, values, ["draft2020-12"])
    expectParity({ prefixItems: [{}], items: false }, values, ["draft2020-12"])
    expectParity({ contains: bad }, values)
    expectParity({ contains: bad, minContains: 0 }, values, ["draft2020-12"])
    expectParity({ contains: bad, minContains: 3, maxContains: 1 }, values, ["draft2020-12"])
    expectParity({ propertyNames: bad }, values)
    expectParity({ additionalProperties: bad }, values)
    expectParity({ dependencies: { a: bad } }, values)
    expectParity({ properties: { a: bad } }, values)
    expectParity({ patternProperties: { a: bad } }, values)
    expectParity({ dependentSchemas: { a: bad } }, values, ["draft2020-12"])
    expectParity({ unevaluatedProperties: bad }, values, ["draft2020-12"])
    expectParity({ unevaluatedItems: bad }, values, ["draft2020-12"])
    expectParity({ $ref: "#/definitions/x", definitions: { x: bad } }, values)
    expectParity({ $ref: "#/definitions/x", type: "string", definitions: { x: bad } }, values)
  })
})

describe("document references next to keywords", () => {
  it("keeps resolvable references as aliases and makes unresolvable ones with siblings a missing reference", () => {
    const doc = {
      a: { $ref: "#/t", description: "d" },
      b: { $ref: "#/t", type: "string" },
      c: { $ref: "#/missing", type: "string" },
      t: { type: "number" },
    }
    const v = new DocumentValidator(doc)
    const at = (p: string) => {
      const node = v.nodeAt(p)
      if (node === undefined) throw new Error(p)
      return node
    }
    expect(v.check(at("/a"), 1)).toBeNull()
    expect(v.check(at("/b"), 1)).toBeNull()
    expect(v.check(at("/c"), 1)).toBe("skip")
  })
})
