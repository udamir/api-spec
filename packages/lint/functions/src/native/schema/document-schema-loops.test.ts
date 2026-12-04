import { describe, expect, it } from "vite-plus/test"
import { run, REDOCLY } from "../../../test/native-c4c-support.ts"
import { documentSchema } from "./document-schema.ts"
import { refLoops } from "./document-schema-loops.ts"
import { isRefLoop } from "./document-schema-refs.ts"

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

  it("finds each looping reference once, in document order, also in lists", () => {
    const shared = { $ref: "#/x/0" }
    expect(refLoops({ x: [shared, shared], y: shared })).toEqual([{ path: ["x", 0, "$ref"], ref: "#/x/0" }])
    expect(refLoops(LOOP).map(({ path }) => path.join("/"))).toEqual([
      "components/schemas/A/$ref",
      "components/schemas/B/$ref",
      "components/schemas/D/$ref",
      "components/schemas/G/$ref",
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
