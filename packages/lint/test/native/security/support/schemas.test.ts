import { describe, expect, it } from "vite-plus/test"
import { allows, has, isEnumerated, parameterSchema, typesOf } from "../../../../src/native/security/support/schemas.ts"

describe("security schemas", () => {
  it("reads the types of a schema", () => {
    expect(typesOf({ type: "string" })).toEqual(["string"])
    expect(typesOf({ type: ["string", null, "null"] })).toEqual(["string", "null"])
    expect(typesOf({ type: 1 })).toEqual([])
    expect(typesOf(undefined)).toEqual([])
    expect(allows({ type: ["integer"] }, "integer")).toBe(true)
  })

  it("tells members and enumerations", () => {
    expect(has({ maxLength: 0 }, "maxLength")).toBe(true)
    expect(has({}, "maxLength")).toBe(false)
    expect(isEnumerated({ const: null })).toBe(true)
    expect(isEnumerated({ enum: [] })).toBe(true)
    expect(isEnumerated({})).toBe(false)
  })

  it("finds the schema of a parameter", () => {
    const root = { components: { schemas: { Id: { type: "integer" } } } }
    expect(parameterSchema(root, { schema: { $ref: "#/components/schemas/Id" } })).toEqual({ type: "integer" })
    expect(parameterSchema(root, { content: { a: "x", b: { schema: { type: "string" } } } })).toEqual({
      type: "string",
    })
    expect(parameterSchema(root, { content: {} })).toBeUndefined()
    expect(parameterSchema(root, { in: "query", type: "integer" })).toEqual({ in: "query", type: "integer" })
  })
})
