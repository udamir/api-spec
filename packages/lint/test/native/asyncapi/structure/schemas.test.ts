import { describe, expect, it } from "vite-plus/test"
import { loadSchemas, schemaOf } from "../../../../src/native/asyncapi/structure/schemas.ts"

const idOf = (schema: unknown): unknown => (schema as { $id?: unknown }).$id

describe("AsyncAPI schemas", () => {
  it("loads the schema set once and picks the schema of a version", async () => {
    expect(schemaOf("2.6.0")).toBeUndefined()
    const loading = loadSchemas()
    expect(loadSchemas()).toBe(loading)
    await loading
    expect(loadSchemas()).toBeUndefined()
    expect(idOf(schemaOf("2.6.0"))).toBe("http://asyncapi.com/definitions/2.6.0/asyncapi.json")
    expect(idOf(schemaOf("3.0.1"))).toBe("http://asyncapi.com/definitions/3.0.0/asyncapi.json")
    expect(idOf(schemaOf("2.9.0"))).toBe("http://asyncapi.com/definitions/2.6.0/asyncapi.json")
    expect(idOf(schemaOf("3.12.0"))).toBe("http://asyncapi.com/definitions/3.1.0/asyncapi.json")
    expect(schemaOf("4.0.0")).toBeUndefined()
    expect(schemaOf("three")).toBeUndefined()
    expect(schemaOf(3)).toBeUndefined()
  })
})
