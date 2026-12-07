import { describe, expect, it } from "vite-plus/test"
import { openapi } from "../../native-api-support.ts"
import { oasVersion, placePath, refPlace, resolveRef } from "../../../../src/rules/native/api/support.ts"

describe("support", () => {
  it("knows the OpenAPI version section", () => {
    expect(["2.0", "3.0.3", "3.1.0", "3.2.0"].map((version) => oasVersion(openapi(version)))).toEqual([
      "oas2",
      "oas3_0",
      "oas3_1",
      "oas3_2",
    ])
    expect(oasVersion({ asyncapi: "3.0.0" })).toBeUndefined()
  })

  it("follows local `$ref` chains and stops at cycles and other files", () => {
    const root = { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: 1, d: { $ref: "#/d" }, e: { $ref: "x.yaml" } }
    expect(resolveRef(root, { $ref: "#/a" })).toEqual({ value: 1, path: ["c"] })
    expect(resolveRef(root, { $ref: "#/d" })).toBeUndefined()
    expect(resolveRef(root, { $ref: "#/e" })).toBeUndefined()
    expect(resolveRef(root, {})).toEqual({ value: {}, path: [] })
  })

  it("resolves written references to files and pointers", () => {
    expect(refPlace("/api/a.yaml", "../b.yaml#/c~1d/%7Be%7D")).toEqual({ source: "/b.yaml", pointer: "#/c~1d/%7Be%7D" })
    expect(refPlace("/api/a.yaml", "#/x")).toEqual({ source: "/api/a.yaml", pointer: "#/x" })
    expect(refPlace("/api/a.yaml", "/abs/./b.yaml#")).toEqual({ source: "/abs/b.yaml", pointer: "#/" })
    expect(placePath({ source: "", pointer: "#/c~1d/%7Be%7D/%E0%A4%A" })).toEqual(["c/d", "{e}", "%E0%A4%A"])
  })
})
