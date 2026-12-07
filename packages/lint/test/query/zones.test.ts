import { describe, expect, it } from "vite-plus/test"
import { compileJsonPath } from "../../src/query/expression.ts"
import { buildZones, childZone, zoneApplies, zoneKeys, type ZonePlan } from "../../src/query/zones.ts"

const zoneOf = (...sources: string[]) => buildZones(sources.map((source) => compileJsonPath(source).zone))

describe("buildZones", () => {
  it("has no zones when an expression starts with a deep step or nothing is walked", () => {
    expect(zoneOf("$.a[*]", "$..b")).toBeUndefined()
    expect(zoneOf("$.a", "$")).toBeUndefined()
    expect(buildZones([])).toBeUndefined()
  })

  it("builds nimma's key trees", () => {
    expect(zoneOf("$.paths[*].get")).toEqual({ paths: { "*": { get: {} } } })
    expect(zoneOf("$.paths.*..parameters")).toEqual({ paths: { "**": null } })
    expect(zoneOf("$.*..y")).toEqual({ "**": null })
    expect(zoneOf("$[a,b].x")).toEqual({ a: { x: {} }, b: { x: {} } })
    expect(zoneOf("$[a,b]..x")).toEqual({ a: { "**": null }, b: { "**": null } })
    expect(zoneOf("$.a..b.c")).toEqual({ a: { "**": null } })
  })

  it("merges the zones of all walked expressions once per shape", () => {
    expect(zoneOf("$.a[*]", "$.b[*].c", "$.a[*]^")).toEqual({ a: { "*": {} }, b: { "*": { c: {} } } })
    expect(zoneOf("$.a.x[*]", "$[*].y")).toEqual({ a: { x: { "*": {} } }, "*": { x: { "*": {} }, y: {} } })
    expect(zoneOf("$[*].x[*]", "$[*].y[*]")).toEqual({ "*": { x: { "*": {} }, y: { "*": {} } } })
    expect(zoneOf("$.a..x", "$.a.b[*]")).toEqual({ a: { "**": null, b: { "*": {} } } })
    expect(zoneOf("$.a.b[*]", "$.a..x")).toEqual({ a: { b: { "*": {} }, "**": null } })
    expect(zoneOf("$.a..x", "$.a..y")).toEqual({ a: { "**": null } })
  })

  it("expands stale zones as nimma does", () => {
    const plan: ZonePlan = {
      kind: "ops",
      key: "k",
      ops: [
        { op: "multiple", keys: ["a", "b"] },
        { op: "allIn" },
        { op: "expand", key: "c" },
        { op: "multiple", keys: ["d"] },
      ],
    }
    expect(buildZones([plan])).toEqual({ a: { "**": null }, b: { "**": null } })
  })
})

describe("zone traversal", () => {
  it("lists the members nimma visits, in zone order", () => {
    expect(zoneKeys({ b: {}, a: {}, z: {} }, { a: 1, b: 2, c: 3 })).toEqual(["b", "a"])
    expect(zoneKeys({ "*": {} }, { a: 1, b: 2 })).toEqual(["a", "b"])
  })

  it("restricts objects below restricted objects only", () => {
    const zone = { a: { x: {} }, b: { "**": null }, "*": null }
    expect(childZone({ a: { x: {} } }, "a", {})).toEqual({ x: {} })
    expect(childZone({ b: { "**": null } }, "b", {})).toBeNull()
    expect(childZone({ a: {} }, "a", [])).toBeNull()
    expect(childZone({ a: {} }, "a", 1)).toBeNull()
    expect(childZone({ a: {} }, "a", Object.freeze({}))).toBeNull()
    expect(childZone({ a: {} }, "a", Object.seal({}))).toBeNull()
    expect(childZone({ a: {} }, "a", Object.preventExtensions({}))).toBeNull()
    expect(childZone(zone, "q", {})).toBeNull()
    expect(childZone({ "*": { y: {} } }, "q", {})).toEqual({ y: {} })
    expect(childZone({ a: null }, "a", {})).toBeNull()
  })

  it("applies to plain extensible objects at the root", () => {
    expect(zoneApplies({})).toBe(true)
    expect(zoneApplies([])).toBe(false)
    expect(zoneApplies(Object.freeze({}))).toBe(false)
  })
})
