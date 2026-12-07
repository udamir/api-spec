import { describe, expect, it } from "vite-plus/test"
import { collect, mapResults } from "../../../src/rules/spectral/results.ts"

const upper = (list: { message: string }[]): { message: string }[] =>
  list.map((r) => ({ message: r.message.toUpperCase() }))

describe("results", () => {
  it("collects now, or later when a part waits", async () => {
    const a = [{ message: "a" }]
    const b = [{ message: "b" }]
    expect(collect([a, b])).toEqual([...a, ...b])
    expect(await collect([a, Promise.resolve(b)])).toEqual([...a, ...b])
  })

  it("maps now or later", async () => {
    expect(mapResults([{ message: "a" }], upper)).toEqual([{ message: "A" }])
    expect(await mapResults(Promise.resolve([{ message: "a" }]), upper)).toEqual([{ message: "A" }])
  })
})
