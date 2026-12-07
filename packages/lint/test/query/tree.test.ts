import { describe, expect, it } from "vite-plus/test"
import { compileJsonPath } from "../../src/query/expression.ts"
import { compileFilter, CONTAINERS, NeedsValue } from "../../src/query/filter-compile.ts"
import { QueryPlan } from "../../src/query/plan.ts"
import { certify, pathTreeOf, type Certified } from "../../src/query/tree.ts"
import type { FilterScope } from "../../src/query/types.ts"
import { zoneCovers, type Zone } from "../../src/query/zones.ts"

const reason = (expression: string, covered = true): string =>
  ((result) => (typeof result === "string" ? result : "certified"))(certify(compileJsonPath(expression), covered))

const certified = (expression: string): Certified => {
  const result = certify(compileJsonPath(expression), true)
  if (typeof result === "string") throw new Error(result)
  return result
}

const steps = (...names: (readonly string[] | undefined)[]) => names.map((n) => ({ deep: false, names: n }))

const needs = (): never => {
  throw new NeedsValue("a $ref")
}

const broken = (): never => {
  throw new TypeError("x")
}

describe("certify", () => {
  it("certifies member, union, wildcard and deep steps, a last filter and a trailing ~", () => {
    for (const expression of [
      "$",
      "$.paths[*][get,put]",
      "$..description",
      "$..[?(@ && @.enum)]",
      "$.paths[*]~",
      "$.tags[*].name",
      "$..content..[?(@.schema)]",
    ])
      expect(reason(expression), expression).toBe("certified")
  })

  it("names why an expression stays on the fallback route", () => {
    expect(reason("$.paths[*]^")).toBe("parent")
    expect(reason("$.a[1:2]")).toBe("slice")
    expect(reason("$..")).toBe("all-parents")
    expect(reason("$.paths./pets.get")).toBe("jsonpath-plus")
    expect(reason("$[?(@.a)].b")).toBe("misplaced-filter")
    expect(reason("$.servers.0")).toBe("fixed-index-name")
    expect(reason("$.a[0]")).toBe("fixed-index-name")
    expect(reason("$..a..[0]..b")).toBe("exact-member")
    expect(reason("$.paths['x-*']")).toBe("pattern-name")
    expect(reason("$[info,$ref][*]")).toBe("pattern-name")
    expect(reason("$..[?(@property === 'x')].y")).toBe("filter-not-last")
    expect(reason("$..[?(@parent.x)]")).toBe("filter-context")
    expect(reason("$..[?(@root.x)]")).toBe("filter-context")
    expect(reason("$.a[*]", false)).toBe("zone")
  })
})

describe("pathTreeOf", () => {
  it("nests the steps, a deep step as its keys and `/**` to them, the leaf at the match", () => {
    const leaf = { kinds: ["k"] }
    expect(pathTreeOf(certified("$"), leaf)).toEqual({ kinds: ["k"] })
    expect(pathTreeOf(certified("$.a[b,c][*]"), leaf)).toEqual({
      "/a": { "/b": { "/*": { kinds: ["k"] } }, "/c": { "/*": { kinds: ["k"] } } },
    })
    expect(pathTreeOf(certified("$..x"), leaf)).toEqual({ "/x": { kinds: ["k"] }, "/**": { "/x": { kinds: ["k"] } } })
    const filtered = certified("$..[?(@.y)]")
    expect(filtered.filter?.source).toBe("@.y")
    expect(pathTreeOf(filtered, leaf)).toEqual({ "/*": { kinds: ["k"] }, "/**": { "/*": { kinds: ["k"] } } })
  })

  it("writes names as escaped key segments: `~`, `/` and `*` in a name read as themselves", () => {
    const leaf = { kinds: ["k"] }
    expect(pathTreeOf(certified("$.paths['/a~b'][get,'x*y']"), leaf)).toEqual({
      "/paths": { "/~1a~0b": { "/get": { kinds: ["k"] }, "/x~2y": { kinds: ["k"] } } },
    })
  })
})

describe("zones", () => {
  it("cover a walked expression whose members the zones visit", () => {
    const zone: Zone = { paths: { "*": { get: null } }, info: { contact: { "**": null } }, tags: { "*": null } }
    expect(zoneCovers(zone, steps(["paths"], undefined, ["get"], ["x"]))).toBe(true)
    expect(zoneCovers(zone, steps(["paths"], ["a"], ["post"]))).toBe(false)
    expect(zoneCovers(zone, steps(["info"], ["contact"], ["name"]))).toBe(true)
    expect(zoneCovers(zone, steps(["tags"], ["0"], ["name"]))).toBe(true)
    expect(zoneCovers(zone, steps(["info"], undefined))).toBe(false)
    expect(zoneCovers(zone, steps(["paths"]))).toBe(true)
    expect(zoneCovers(zone, steps(["webhooks"]))).toBe(false)
    expect(zoneCovers(zone, [{ deep: true, names: ["x"] }])).toBe(false)
    expect(zoneCovers(null, steps(["a"]))).toBe(true)
    expect(zoneCovers({ a: { b: {} } }, steps(["a"], ["b"], ["c"]))).toBe(false)
  })

  it("are a plan's: fixed paths and plans without zones are covered", () => {
    const zoned = new QueryPlan(["$.paths[*].get", "$.info.title"])
    expect(zoned.zoned).toBe(true)
    expect(zoned.covers(compileJsonPath("$.info.title"))).toBe(true)
    expect(zoned.covers(compileJsonPath("$.paths[*].get"))).toBe(true)
    expect(zoned.covers(compileJsonPath("$.tags[*]"))).toBe(false)
    expect(zoned.covers(compileJsonPath("$.paths[*][get,put]"))).toBe(false)
    expect(new QueryPlan(["$..x"]).covers(compileJsonPath("$.tags[*]"))).toBe(true)
  })

  it("can be built from another group than the plan's expressions", () => {
    expect(new QueryPlan(["$.a[*]"], { zones: ["$..b", "$.a[*]"] }).zoned).toBe(false)
    expect(new QueryPlan(["$.a[*]"], { zones: ["$.a[*]", "$.c[*]"] }).zoned).toBe(true)
  })
})

/** A scope of one filter evaluation. */
const scope = (value: unknown, read?: (object: unknown, key: unknown) => unknown): FilterScope => ({
  value,
  key: "k",
  root: undefined,
  ancestor: () => undefined,
  ancestorKey: () => undefined,
  path: () => [],
  ...(read === undefined ? {} : { read }),
})

describe("the resolving variant of a filter", () => {
  const program = compileFilter("@.type === 'array' && @.items.type", "nimma")

  it("reads members through the scope's read, plain without one", () => {
    const value = { type: "array", items: { type: "x" } }
    expect(program.resolving()(scope(value))).toBe(true)
    const reads: unknown[] = []
    const read = (object: unknown, key: unknown): unknown => (reads.push(key), Reflect.get(Object(object), String(key)))
    expect(program.resolving()(scope(value, read))).toBe(true)
    expect(reads).toEqual(["type", "items", "type"])
    expect(program.resolving()).toBe(program.resolving())
  })

  it("lets NeedsValue through and makes other errors false", () => {
    expect(() => program.resolving()(scope({}, needs))).toThrow(NeedsValue)
    expect(program.resolving()(scope({}, broken))).toBe(false)
    expect(program.usesRoot).toBe(false)
    expect(compileFilter("@root.x", "nimma").usesRoot).toBe(true)
    expect(CONTAINERS.resolving()(scope({}))).toBe(true)
  })
})
