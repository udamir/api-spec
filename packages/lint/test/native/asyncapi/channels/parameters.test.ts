import { describe, expect, it } from "vite-plus/test"
import { declaredParameters } from "../../../../src/native/asyncapi/channels/parameters.ts"

describe("declaredParameters", () => {
  it("lists the keys of the parameters map, none without it, undefined when unreadable", () => {
    expect(declaredParameters({ parameters: { a: {}, b: { $ref: "#/x" } } })).toEqual(["a", "b"])
    expect(declaredParameters({})).toEqual([])
    expect(declaredParameters({ parameters: { $ref: "#/x" } })).toBeUndefined()
    expect(declaredParameters({ parameters: "x" })).toBeUndefined()
  })
})
