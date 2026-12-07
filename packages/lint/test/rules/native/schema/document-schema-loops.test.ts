import { describe, expect, it } from "vite-plus/test"
import { run, REDOCLY } from "../../native-c4c-support.ts"
import { documentSchema } from "../../../../src/rules/native/schema/document-schema.ts"
import { isRefLoop } from "../../../../src/rules/native/schema/document-schema-refs.ts"

const LOOP = {
  openapi: "3.0.3",
  info: { title: "T", version: "1" },
  paths: {},
  components: {
    schemas: {
      A: { $ref: "#/components/schemas/B" },
      B: { $ref: "#/components/schemas/A" },
      C: { type: "object", properties: { child: { $ref: "#/components/schemas/C" } } },
      D: { $ref: "#/components/schemas/A" },
      E: { $ref: "other.yaml#/X" },
      F: { $ref: "#/components/schemas/missing" },
      G: { $ref: "#/components/schemas/G" },
    },
  },
}

describe("document-schema, reference loops", () => {
  it("tells a loop that reaches no value from recursion, missing targets and other files", () => {
    const schemas = LOOP.components.schemas
    expect(isRefLoop(LOOP, schemas.A)).toBe(true)
    expect(isRefLoop(LOOP, schemas.D)).toBe(true)
    expect(isRefLoop(LOOP, schemas.G)).toBe(true)
    expect(isRefLoop(LOOP, schemas.C.properties.child)).toBe(false)
    expect(isRefLoop(LOOP, schemas.E)).toBe(false)
    expect(isRefLoop(LOOP, schemas.F)).toBe(false)
  })

  it("reports each looping reference once, in walk order, also in lists", () => {
    const shared = { $ref: "#/components/schemas/S/allOf/0" }
    const doc = { ...LOOP, components: { schemas: { S: { allOf: [shared, shared] }, T: { items: shared } } } }
    expect(run(documentSchema, doc, {}, { repeats: true })).toEqual([
      '/components/schemas/S/allOf/0/$ref Reference "#/components/schemas/S/allOf/0" loops without reaching a value',
    ])
  })

  it("reports them at the reference under the native profile with either validator, not under Redocly's", () => {
    const expected = [
      '/components/schemas/A/$ref Reference "#/components/schemas/B" loops without reaching a value',
      '/components/schemas/B/$ref Reference "#/components/schemas/A" loops without reaching a value',
      '/components/schemas/D/$ref Reference "#/components/schemas/A" loops without reaching a value',
      '/components/schemas/G/$ref Reference "#/components/schemas/G" loops without reaching a value',
    ]
    expect(run(documentSchema, LOOP)).toEqual(expected)
    expect(run(documentSchema, LOOP, { options: { validator: "type-tree" } })).toEqual(expected)
    expect(run(documentSchema, LOOP, REDOCLY).filter((line) => line.includes("loops"))).toEqual([])
  })
})
