import type { JsonPath, ParsedDocument } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { memoryDocument, memoryFiles } from "./memory.ts"
import { bundle } from "../../src/resolve/bundle.ts"
import { createInventory } from "../../src/resolve/inventory.ts"
import { resolvedPlaceKey, type OriginContext } from "../../src/resolve/origin.ts"
import type { GraphResolution } from "../../src/resolve/resolve.ts"
import type { Inventory } from "../../src/resolve/types.ts"

const ENTRY = "/repo/openapi.json"

const document = () => ({
  a1: { $ref: "#/defs/A" },
  a2: { $ref: "#/defs/A" },
  nested: { p: { $ref: "#/defs/A" } },
  c: { $ref: "#/defs/C" },
  d: { $ref: "#/defs/D" },
  withSibling: { $ref: "#/defs/A", description: "d" },
  defs: {
    A: { type: "object", properties: { x: { type: "string" }, b: { $ref: "#/defs/B" } }, required: ["x"] },
    B: { type: "string", enum: [1, 2] },
    C: { properties: { q: { $ref: "#/defs/A" } } },
    D: { properties: { q: { $ref: "#/defs/A" } } },
    Self: { properties: { self: { $ref: "#/defs/Self" } } },
  },
})

const open = async (data: unknown, source: string | null = ENTRY): Promise<Inventory> =>
  createInventory(await bundle(memoryDocument(source, data), memoryFiles({})))

const origin = (inventory: Inventory, path: JsonPath) => {
  const found = inventory.origin(path, true)
  return found === null ? null : [found.document.source, found.path, found.missing]
}

/** Paths below a place: existing members, a missing member, missing members below existing ones, the place itself. */
const RELATIVE: readonly JsonPath[] = [
  [],
  ["type"],
  ["properties"],
  ["properties", "x"],
  ["properties", "x", "type"],
  ["properties", "b"],
  ["properties", "b", "enum", 1],
  ["properties", "nope"],
  ["properties", "x", "nope", "deeper"],
  ["nope"],
  ["nope", "properties"],
  ["required", 0],
]

/** The key of a place in a hand-made bundle (walks no real bundle produces). */
const handMadeKey = (raw: unknown, data: unknown, resolved: unknown, path: JsonPath) => {
  const entry: ParsedDocument = memoryDocument(ENTRY, raw)
  const context = { entry, data, state: { originMap: null, entryId: ENTRY } } as unknown as OriginContext
  const resolution = {
    graph: { sites: [], siteOf: () => undefined },
    resolved,
    cut: new WeakSet(),
  } as unknown as GraphResolution
  return resolvedPlaceKey(context, resolution, path)
}
describe("Inventory#placeKey", () => {
  it("gives places of one shared node, however reached, keys that map every relative path alike", async () => {
    const inventory = await open(document())
    const places: JsonPath[] = [["a1"], ["a2"], ["nested", "p"], ["c", "properties", "q"], ["d", "properties", "q"]]
    const keys = places.map((place) => inventory.placeKey(place))
    expect(keys.every((key) => key !== undefined)).toBe(true)
    // a `$ref` written at the place: one key; crossed inside the place: the last segment is part of the key
    expect(new Set(keys.slice(0, 3)).size).toBe(1)
    expect(keys[3]).toBe(keys[4])
    expect(keys[3]).not.toBe(keys[0])
    for (const [i, place] of places.entries())
      for (const [j, other] of places.entries())
        if (keys[i] === keys[j])
          for (const relative of RELATIVE)
            expect(origin(inventory, [...place, ...relative])).toEqual(origin(inventory, [...other, ...relative]))
  })

  it("has no key where the mapping reads more of the place", async () => {
    const inventory = await open(document())
    // written in the entry, a `$ref` with siblings, a `$ref` kept on a cycle
    expect(inventory.placeKey(["defs", "A"])).toBeUndefined()
    expect(inventory.placeKey(["withSibling"])).toBeUndefined()
    expect(inventory.placeKey(["defs", "Self", "properties", "self"])).toBeUndefined()
    expect(inventory.placeKey([])).toBeUndefined()
  })

  it("has no key without references, without a source, or with a failed reference", async () => {
    expect((await open({ a: { b: 1 } })).placeKey(["a"])).toBeUndefined()
    expect((await open(document(), null)).placeKey(["a1"])).toBeUndefined()
    const failed = await open({ ...document(), broken: { $ref: "#/defs/Nope" } })
    expect(failed.placeKey(["a1"])).toBeUndefined()
    expect(failed.placeKey(["a2"])).toBeUndefined()
  })

  it("has no key when a walk stops inside the place", () => {
    // the bundle walk, the entry walk at a scalar, the resolved walk at a scalar
    expect(handMadeKey({ a: { $ref: "#/b" } }, {}, { a: {} }, ["a"])).toBeUndefined()
    expect(handMadeKey({ a: 1 }, { a: 1 }, { a: { b: {} } }, ["a", "b"])).toBeUndefined()
    expect(handMadeKey({ a: { $ref: "#/b" } }, { a: { $ref: "#/b" } }, { a: 1 }, ["a", "b"])).toBeUndefined()
  })
})

describe("the origin walk's trail", () => {
  it("maps paths and keys places alike in any order (each walk resumes after the prefix it shares with the last)", async () => {
    const shared = await open(document())
    const places: JsonPath[] = [
      ["a1"],
      ["nested", "p"],
      ["c", "properties", "q"],
      ["defs", "C", "properties", "q"],
      ["withSibling"],
      ["broken"],
      [],
    ]
    const paths = places.flatMap((place) => RELATIVE.map((relative) => [...place, ...relative]))
    // a fixed shuffle: forward, backward and interleaved orders share prefixes in different ways
    const orders = [
      paths,
      paths.toReversed(),
      paths.filter((_, i) => i % 2 === 0).concat(paths.filter((_, i) => i % 2)),
    ]
    for (const order of orders)
      for (const path of order) {
        const fresh = await open(document())
        expect(origin(shared, path), path.join("/")).toEqual(origin(fresh, path))
        expect(shared.placeKey(path)).toBe(fresh.placeKey(path))
      }
  })

  it("hands out origin paths of their own", async () => {
    const inventory = await open(document())
    const first = inventory.origin(["a1", "properties", "x"], true)
    // the next walk resumes on the same tokens, after `properties`
    inventory.origin(["a1", "properties", "b", "enum"], true)
    expect(first?.path).toEqual(["defs", "A", "properties", "x"])
  })
})
