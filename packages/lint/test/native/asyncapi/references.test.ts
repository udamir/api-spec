import { describe, expect, it } from "vite-plus/test"
import { follow, inlineMembers, localPath, refOf } from "../../../src/native/asyncapi/references.ts"

const ROOT = {
  channels: { a: { $ref: "#/components/channels/b" }, loop: { $ref: "#/channels/loop" }, far: { $ref: "x.yaml" } },
  components: { channels: { b: { address: "b" }, s: "text" } },
}

describe("AsyncAPI references", () => {
  it("reads the $ref of a Reference Object and the path of a local one", () => {
    expect(refOf({ $ref: "#/a" })).toBe("#/a")
    expect(refOf({ $ref: 1 })).toBeUndefined()
    expect(refOf("x")).toBeUndefined()
    expect(localPath("#/a/b~1c")).toEqual(["a", "b/c"])
    expect(localPath("other.yaml#/a")).toBeUndefined()
  })

  it("follows local references to an object, stopping at cycles, other documents and non-objects", () => {
    expect(follow(ROOT, ["channels", "a"])).toEqual({
      paths: [
        ["channels", "a"],
        ["components", "channels", "b"],
      ],
      value: { address: "b" },
    })
    expect(follow(ROOT, ["channels", "loop"]).value).toBeUndefined()
    expect(follow(ROOT, ["channels", "far"]).value).toBeUndefined()
    expect(follow(ROOT, ["components", "channels", "s"]).value).toBeUndefined()
  })

  it("lists the inline objects of a map", () => {
    expect(inlineMembers(ROOT, ["components", "channels"])).toEqual([["b", { address: "b" }]])
    expect(inlineMembers(ROOT, ["channels", "a", "$ref"])).toEqual([])
  })
})
