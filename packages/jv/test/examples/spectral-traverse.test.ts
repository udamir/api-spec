// The json-schema-traverse walk of Spectral against json-schema-traverse 1.0.0, and oasExample's schema rewrites.

import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import {
  cleanSchema,
  nullableFromExtension,
  relaxRequired,
  traverse,
  type Visit,
} from "../../src/examples/spectral-traverse.ts"

const require = createRequire(createRequire(import.meta.url).resolve("ajv"))
const oracle = require("json-schema-traverse")

const SCHEMA = {
  type: "object",
  properties: { a: { allOf: [{ type: "string" }, { items: [{ id: "x" }] }] }, "b/c": { not: { required: ["a"] } } },
  items: { properties: { z: {} } },
  definitions: { d: { anyOf: [{}, 1] }, e: 2 },
  example: { id: 1, nested: { id: 2 } },
  constructor: [{ type: "x" }],
  toString: { p: { type: "y" } },
  oneOf: "not an array",
  dependencies: ["a"],
  patternProperties: 5,
  enum: [{ id: 3 }],
  x: { $id: "y", id: "z" },
}

const visits = (allKeys: boolean): unknown[] => {
  const mine: unknown[] = []
  traverse(SCHEMA, allKeys, (v: Visit) => mine.push([v.pointer, v.parentPointer, v.parentKeyword, v.key]))
  return mine
}

describe("traverse", () => {
  it.each([false, true])("visits like json-schema-traverse (allKeys %s)", (allKeys) => {
    const expected: unknown[] = []
    oracle(SCHEMA, { allKeys }, (...args: unknown[]) => expected.push([args[1], args[3], args[4], args[6]]))
    expect(visits(allKeys)).toEqual(expected)
    traverse(1, allKeys, () => expect.unreachable())
  })
})

describe("schema rewrites", () => {
  it("cleanSchema deletes ids of non-schema objects", () => {
    const schema = structuredClone(SCHEMA)
    cleanSchema(schema)
    expect(schema.example).toEqual({ nested: {} })
    expect(schema.x).toEqual({ $id: "y" })
    expect(schema.properties.a.allOf[1]).toEqual({ items: [{ id: "x" }] })
  })

  it("relaxRequired drops readOnly or writeOnly properties from required, except under not", () => {
    const schema = {
      required: ["r", "w", "n"],
      properties: {
        r: { readOnly: true },
        w: { writeOnly: true },
        n: { not: { required: ["q"], properties: { q: { readOnly: true } } } },
      },
      items: { required: ["r"], properties: { r: { readOnly: true } } },
      allOf: [{ required: "r", properties: { r: { readOnly: true } } }],
    }
    const request = structuredClone(schema)
    relaxRequired(request, true, false)
    expect(request.required).toEqual(["w", "n"])
    expect(request.items).toEqual({ properties: { r: { readOnly: true } } })
    expect(request.properties.n.not.required).toEqual(["q"])
    expect(request.allOf[0]?.required).toBe("r")
    const response = structuredClone(schema)
    relaxRequired(response, false, true)
    expect(response.required).toEqual(["r", "n"])
    const none = structuredClone(schema)
    relaxRequired(none, false, false)
    expect(none).toEqual(schema)
  })

  it("rewrites x-nullable", () => {
    const schema = { "x-nullable": true, properties: { a: { "x-nullable": false } } }
    nullableFromExtension(schema)
    expect(schema).toEqual({ nullable: true, properties: { a: { "x-nullable": false } } })
  })
})
