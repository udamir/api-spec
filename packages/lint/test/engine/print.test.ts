import type * as Runtime from "@stoplight/spectral-runtime"
import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import {
  closestPath,
  decodePointerFragment,
  decodeSegment,
  escapedPointer,
  lodashGet,
  printValue,
} from "../../src/engine/print.ts"

const require = createRequire(import.meta.url)
const runtime = require("@stoplight/spectral-runtime") as typeof Runtime
// The oracle is the lodash Spectral itself runs (`lodash` is not a dependency of the workspace packages).
const spectralRequire = createRequire(require.resolve("@stoplight/spectral-core"))
const lodash = spectralRequire("lodash") as { get(data: unknown, path: (string | number)[]): unknown }

const paths: (string | number)[][] = [
  [],
  ["paths", "/pets/{id}", "get"],
  ["a~1b", "c~0d", "~01"],
  [0, "1", "x y", "é", "😀", "–", "#frag", "a?b=c&d", "%", "{}", "[0]", "$ref", "a:b", "'q'", '"dq"'],
  ["ABCXYZ", "0123456789", "_.!~*'()-"],
]

describe("printing", () => {
  it("prints escaped pointers as spectral-runtime does", () => {
    for (const path of paths)
      expect(escapedPointer(path)).toBe(runtime.printPath(path, runtime.PrintStyle.EscapedPointer))
  })

  it("decodes segments as spectral-runtime does", () => {
    for (const segment of ["a~1b~0c", "~01", 3, "plain"])
      expect(decodeSegment(segment)).toBe(runtime.decodeSegmentFragment(segment))
    expect(decodePointerFragment("~1~0")).toBe("/~")
  })

  it("prints values as spectral-runtime does", () => {
    class Pet {
      readonly kind = "pet"
    }
    const nameless = Object.create({ constructor: { name: 42 } }) as object
    const scalarConstructor = Object.create({ constructor: 5 }) as object
    const noConstructor = Object.create(Object.create(null) as object) as object
    const values = [undefined, null, 1, "s", true, [1], /a+b/, {}, Object.create(null), new Pet(), nameless]
    values.push(scalarConstructor, noConstructor, () => 1)
    for (const value of values) expect(printValue(value)).toBe(runtime.printValue(value))
    expect(printValue(Symbol("s"))).toBe("undefined")
  })

  it("finds the closest path as getClosestJsonPath does", () => {
    const data = { a: { b: [1, { c: "x" }] }, s: "text" }
    const probes: (string | number)[][] = [
      [],
      ["a", "b", 1, "c"],
      ["a", "x", "y"],
      ["s", "length"],
      ["a", "constructor", "name"],
      ["a", "b", "length"],
    ]
    for (const path of probes) expect(closestPath(data, path)).toEqual(runtime.getClosestJsonPath(data, path))
    expect(closestPath("scalar", ["a"])).toEqual([])
  })

  it("reads values as lodash get does", () => {
    const data = { a: { b: [1, { c: "x" }] }, s: "text", n: null }
    const probes: (string | number)[][] = [
      ["a", "b", "1", "c"],
      ["s", "length"],
      ["s", 0],
      ["n", "x"],
      ["missing", "x"],
      ["a", "constructor"],
      ["a", "b", "length"],
      [1],
    ]
    for (const path of probes) expect(lodashGet(data, path)).toEqual(lodash.get(data, path))
    expect(lodashGet(5, ["toFixed"])).toBe(lodash.get(5, ["toFixed"]))
  })
})
