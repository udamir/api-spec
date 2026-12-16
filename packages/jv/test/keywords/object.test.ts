import { describe, it } from "vite-plus/test"
import { expectParity } from "../oracle.ts"

const objects: unknown[] = [
  {},
  { a: 1 },
  { a: "x", b: 2 },
  { b: 1, c: 2, d: 3 },
  { "x-a": 1, ab: true },
  { toString: 1 },
  [],
  "o",
]

describe("object keywords", () => {
  it("checks counts and required names", () => {
    expectParity({ minProperties: 1, maxProperties: 2 }, objects)
    expectParity({ required: ["a", "b"] }, objects)
    expectParity({ required: ["toString"] }, objects)
    expectParity({ required: [] }, objects)
  })

  it("checks property names", () => {
    expectParity({ propertyNames: { maxLength: 1 } }, objects)
    expectParity({ propertyNames: {} }, objects)
    expectParity({ propertyNames: { not: { const: "c" } } }, objects)
  })

  it("checks properties, pattern properties and additional properties", () => {
    expectParity({ properties: { a: { type: "string" }, b: {} } }, objects)
    expectParity({ properties: { constructor: { type: "string" } } }, objects)
    expectParity({ properties: { a: true }, additionalProperties: false }, objects)
    expectParity(
      { properties: { a: true }, patternProperties: { "^x-": {} }, additionalProperties: { type: "number" } },
      objects,
    )
    const many = Object.fromEntries("abcdefghij".split("").map((k) => [k, {}]))
    expectParity({ properties: many, additionalProperties: false }, [...objects, { z: 1 }])
    expectParity({ additionalProperties: {} }, objects)
    expectParity({ patternProperties: { "^[a-c]$": { type: "number" }, "^b": { minimum: 2 } } }, objects)
    expectParity({ patternProperties: { "^a": {} } }, objects)
    expectParity({ patternProperties: { "^[bcd]$": { type: "string" } } }, objects)
    expectParity({ anyOf: [{ patternProperties: { "^[bcd]$": { type: "string" } } }, { type: "array" }] }, objects)
  })

  it("finds the present properties of many from the object's keys, and looks up every name otherwise", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i"]
    const many = { properties: Object.fromEntries(names.map((n) => [n, { type: "string" }])) }
    const inherited = Object.create({ a: 1 }) as object
    Object.assign(inherited, { b: 2 })
    expectParity(many, [...objects, { i: 1, a: 2, e: "x" }, Object.assign(Object.create(null), { c: 1 }), inherited])
    expectParity({ properties: { ...many.properties, constructor: { type: "string" } } }, [{}, { a: 1 }])
    expectParity({ properties: { ...many.properties, constructor: { type: "string" } }, additionalProperties: false }, [
      {},
      { a: "x", z: 1 },
      { constructor: "c" },
    ])
    const own = JSON.parse(
      '{"properties":{"a":{},"b":{},"c":{},"d":{},"e":{},"f":{},"g":{},"h":{},"i":{},"__proto__":{}},"additionalProperties":false}',
    ) as object
    const eight = JSON.parse(
      '{"properties":{"a":{},"b":{},"c":{},"d":{},"e":{},"f":{},"g":{},"__proto__":{}},"additionalProperties":false}',
    ) as object
    const data = [JSON.parse('{"__proto__":1}'), JSON.parse('{"a":1,"z":2}'), { a: 1 }]
    expectParity(own, data)
    expectParity(eight, data)
  })

  it("checks dependencies", () => {
    expectParity({ dependencies: { a: ["b", "c"], b: ["d"], c: [] } }, objects)
    expectParity(
      { dependencies: { a: { required: ["b"] }, b: {}, c: { properties: { c: { type: "string" } } } } },
      objects,
    )
    expectParity({ dependentRequired: { a: ["b", "c"], b: [] } }, objects, ["draft2019-09", "draft2020-12"])
    expectParity({ dependentSchemas: { a: { required: ["c"] }, b: true } }, objects, ["draft2019-09", "draft2020-12"])
    expectParity({ anyOf: [{ dependentRequired: { a: ["b"] } }, { type: "array" }] }, objects, ["draft2020-12"])
  })
})
