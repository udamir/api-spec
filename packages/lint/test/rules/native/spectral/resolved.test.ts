import { describe, expect, it } from "vite-plus/test"
import { member, members, placesAt, resolve, rootPlace } from "../../../../src/rules/native/spectral/resolved.ts"

describe("resolve", () => {
  const root = { a: { $ref: "#/b" }, b: { $ref: "#/c" }, c: 1, loop: { $ref: "#/loop" }, bad: { $ref: "#x" } }

  it("follows chains of local references to their target", () => {
    expect(resolve(root, root.a, ["a"])).toEqual({ value: 1, path: ["c"] })
  })

  it("keeps references it cannot follow as written", () => {
    for (const ref of ["#x", "#/missing", "other.yaml#/a", "#/loop"]) {
      const value = { $ref: ref }
      expect(resolve(root, value, ["v"])).toEqual({ value, path: ["v"] })
    }
    expect(resolve(root, root.loop, ["loop"]).path).toEqual(["loop"])
    expect(resolve(root, "text", ["t"])).toEqual({ value: "text", path: ["t"] })
  })

  it("reads members and places through references", () => {
    const data = { list: [{ $ref: "#/item" }, 2], item: { name: "n" }, map: { k: { $ref: "#/item" } } }
    const place = rootPlace(data)
    expect(members(data, { value: data.list, path: ["list"] })).toEqual([
      { value: data.item, path: ["item"], key: 0 },
      { value: 2, path: ["list", 1], key: 1 },
    ])
    expect(members(data, { value: 3, path: [] })).toEqual([])
    expect(member(data, place, "none")).toBeUndefined()
    expect(member(data, { value: "s", path: [] }, "length")).toBeUndefined()
    expect(placesAt(data, place, ["map", "*", "name"])).toEqual([{ value: "n", path: ["item", "name"] }])
    expect(placesAt(data, place, ["map", ["k", "x"]])).toEqual([{ value: data.item, path: ["item"] }])
  })
})
