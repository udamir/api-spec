import { describe, expect, it } from "vite-plus/test"
import { lookupPacked, packSourceMap, unpackSourceMaps } from "../../../src/parse/proto/packed-map.ts"

const at = (file: string, line: number, column = 0) => ({
  file,
  start: { line, column },
  end: { line, column: column + 3 },
})

describe("packed source maps", () => {
  it("find every entry, the first of a repeated pointer, and nothing else", () => {
    const entries: [string, ReturnType<typeof at>][] = [
      ["#/files/a.proto", at("a.proto", 0)],
      ["#/components/messages/a.M", at("a.proto", 3, 2)],
      ["#/components/messages/a.M", at("a.proto", 9)],
      ["#/components/messages/ü.Ω", at("ü.proto", 1)],
    ]
    for (let i = 0; i < 300; i++) entries.push([`#/components/messages/a.M${String(i)}`, at("b.proto", i)])
    const map = packSourceMap(entries)
    expect(map.table.length).toBe(1024)
    expect(lookupPacked([map], "#/components/messages/a.M")).toEqual(at("a.proto", 3, 2))
    expect(lookupPacked([map], "#/components/messages/ü.Ω")).toEqual(at("ü.proto", 1))
    for (let i = 0; i < 300; i++)
      expect(lookupPacked([map], `#/components/messages/a.M${String(i)}`)).toEqual(at("b.proto", i))
    expect(lookupPacked([map], "#/components/messages/a")).toBeUndefined()
    expect(lookupPacked([map], "#/components/messages/a.M1000")).toBeUndefined()
    const record = unpackSourceMaps([map, packSourceMap([["#/files/a.proto", at("x.proto", 5)]])])
    expect(Object.keys(record)).toHaveLength(303)
    expect(record["#/files/a.proto"]).toEqual(at("a.proto", 0))
  })

  it("look in each map in turn", () => {
    const first = packSourceMap([["#/a", at("a.proto", 1)]])
    const second = packSourceMap([
      ["#/a", at("b.proto", 2)],
      ["#/b", at("b.proto", 3)],
    ])
    expect(lookupPacked([first, second], "#/a")?.file).toBe("a.proto")
    expect(lookupPacked([first, second], "#/b")?.file).toBe("b.proto")
    expect(lookupPacked([], "#/a")).toBeUndefined()
    expect(packSourceMap([]).table.length).toBe(2)
  })

  it("look in more maps than a lookup reads first slots for at first", () => {
    const maps = Array.from({ length: 20 }, (_, i) => packSourceMap([[`#/m${String(i)}`, at(`${String(i)}.proto`, i)]]))
    expect(lookupPacked(maps, "#/m19")?.file).toBe("19.proto")
    expect(lookupPacked(maps, "#/m3")?.file).toBe("3.proto")
    expect(lookupPacked(maps, "#/none")).toBeUndefined()
  })
})
