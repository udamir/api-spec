import { describe, expect, it } from "vite-plus/test"
import { displayPath, pointer, position, resultPath, sourceUri } from "../../src/report/location.ts"
import { range, result } from "./cases.ts"

describe("displayPath", () => {
  it("prints absolute paths below cwd relative to it, with /", () => {
    expect(displayPath("/work/api/a.yaml", "/work")).toBe("api/a.yaml")
    expect(displayPath("/other/a.yaml", "/work")).toBe("../other/a.yaml")
    expect(displayPath("/work", "/work")).toBe(".")
  })

  it("keeps URLs, relative paths, and absolute paths without cwd", () => {
    expect(displayPath("https://example.com/a.yaml", "/work")).toBe("https://example.com/a.yaml")
    expect(displayPath("api/a.yaml", "/work")).toBe("api/a.yaml")
    expect(displayPath("/work/a.yaml", undefined)).toBe("/work/a.yaml")
  })
})

describe("sourceUri", () => {
  it("percent-encodes relative path segments", () => {
    expect(sourceUri("/work/my api/a#1.yaml", "/work")).toBe("my%20api/a%231.yaml")
  })

  it("writes absolute paths as file URLs and keeps URLs", () => {
    expect(sourceUri("/work/a b.yaml", undefined)).toBe("file:///work/a%20b.yaml")
    expect(sourceUri("https://example.com/a.yaml", "/work")).toBe("https://example.com/a.yaml")
  })
})

describe("positions and pointers", () => {
  it("prints 1-based positions and <input> without a source", () => {
    const located = result("r", "m", 0, { range: range(4, 7) })
    expect(position(located)).toBe("5:8")
    expect(resultPath(located, "/work")).toBe("<input>")
  })

  it("writes RFC 6901 pointers", () => {
    expect(pointer([])).toBe("")
    expect(pointer(["paths", "/a~b/{id}", 0])).toBe("/paths/~1a~0b~1{id}/0")
  })
})
