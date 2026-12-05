import { describe, expect, it } from "vite-plus/test"
import { member, members, placesAt, resolve, rootPlace } from "./resolved.ts"
import { resolvedObjects } from "./walk.ts"

const paths = (root: unknown, entry: unknown = root): string[] =>
  resolvedObjects(root, entry)
    .map((object) => `${object.path.join("/")}${object.nested ? "" : " (root)"}`)
    .sort()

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

describe("resolvedObjects", () => {
  it("lists every object once per place, references replaced by their target, each target once", () => {
    const shared = { leaf: {} }
    const root = { a: shared, b: shared, r1: { $ref: "#/t" }, r2: { $ref: "#/t" }, t: { x: [{}] }, s: "text" }
    expect(paths(root)).toEqual([" (root)", "a", "a/leaf", "b", "b/leaf", "t", "t/x", "t/x/0"])
  })

  it("keeps a reference back to an object on the current path as written, with its members", () => {
    const root = { d: { self: { $ref: "#/d", extra: { e: 1 } } } }
    expect(paths(root)).toEqual([" (root)", "d", "d/self", "d/self/extra"])
  })

  it("ignores the other members of a followed reference, and walks a broken one as written", () => {
    const root = { a: { $ref: "#/b", sibling: {} }, b: {}, c: { $ref: "#/missing", sibling: {} } }
    expect(paths(root)).toEqual([" (root)", "b", "c", "c/sibling"])
  })

  it("leaves out what the bundle added to the entry's objects, also below a reference into the entry", () => {
    const entry = { defs: { own: {} }, ref: { $ref: "ext.yaml" }, list: [{}] }
    const bundle = {
      defs: { own: { $ref: "#/defs/hoisted" }, hoisted: { inner: {} } },
      ref: { inlined: {} },
      list: [{}, {}],
      added: {},
      back: { $ref: "#/defs" },
    }
    expect(paths(bundle, entry)).toEqual([
      " (root)",
      "defs",
      "defs/hoisted",
      "defs/hoisted/inner",
      "list",
      "list/0",
      "ref",
      "ref/inlined",
    ])
  })

  it("starts at the target of a root reference, and lists nothing for a root that is not an object", () => {
    const root = { $ref: "#/doc", doc: { a: {} } }
    expect(paths(root, { $ref: "#/doc", doc: { a: {} } })).toEqual(
      ["doc (root)", "doc/a"].map((p) => p.replace(" (root)", "")).sort(),
    )
    expect(resolvedObjects("text", "text")).toEqual([])
    expect(resolvedObjects({ $ref: "#/s", s: "x" }, {})).toEqual([])
  })

  it("collects once per bundle", () => {
    const root = { a: {} }
    expect(resolvedObjects(root, root)).toBe(resolvedObjects(root, root))
  })
})
