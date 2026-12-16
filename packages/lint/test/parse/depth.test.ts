// The nesting limit: documents nested up to MAX_DEPTH levels are read, deeper ones refused with DocumentTooDeepError,
// whatever the syntax; aliases are shared, so an alias bomb stays small and fast, and an alias that contains itself is
// refused instead of overflowing the stack.

import { describe, expect, it } from "vite-plus/test"
import { dataDepth, MAX_DEPTH } from "../../src/parse/depth.ts"
import { DocumentTooDeepError, parseDocument, parseJson, parseYaml } from "../../src/parse/index.ts"

const flow = (levels: number): string => `${"[".repeat(levels)}${"]".repeat(levels)}`

const block = (levels: number): string =>
  Array.from({ length: levels }, (_, level) => `${"  ".repeat(level)}k:`).join("\n") + " x\n"

const refused = (read: () => unknown): string => {
  try {
    read()
  } catch (error) {
    if (error instanceof DocumentTooDeepError) return error.message
    throw error
  }
  return "read"
}

describe("document depth", () => {
  it("reads MAX_DEPTH levels and refuses one more, in JSON, YAML flow and YAML block style", () => {
    expect(MAX_DEPTH).toBe(2000)
    const message = "Document is nested too deeply: 2001 levels, more than 2000"
    expect(refused(() => parseJson(flow(2000), "/a.json"))).toBe("read")
    expect(refused(() => parseJson(flow(2001), "/a.json"))).toBe(message)
    expect(refused(() => parseJson(`${flow(2001)},`, "/a.json"))).toBe(message)
    expect(refused(() => parseYaml(`x: ${flow(1999)}`, null))).toBe("read")
    expect(refused(() => parseYaml(`x: ${flow(2000)}`, null))).toBe(message)
    expect(refused(() => parseYaml(block(2000), null))).toBe("read")
    expect(refused(() => parseYaml(block(2001), null))).toBe(message)
    const error = new DocumentTooDeepError(2001)
    expect([error.name, error.depth, error instanceof RangeError]).toEqual(["DocumentTooDeepError", 2001, true])
  })

  it("refuses JSON nested deeper than a recursive scan reaches, by its depth", () => {
    expect(refused(() => parseDocument(flow(200_000), "/deep.json"))).toBe(
      "Document is nested too deeply: 200000 levels, more than 2000",
    )
  })

  it("measures a billion-laughs document once per anchor, in linear time", () => {
    const lines = ["a: &a [x, x, x, x, x, x, x, x, x, x]"]
    for (let i = 1; i < 26; i++) {
      const name = String.fromCharCode(97 + i)
      const previous = `*${String.fromCharCode(96 + i)}`
      lines.push(`${name}: &${name} [${Array.from({ length: 10 }, () => previous).join(", ")}]`)
    }
    const start = performance.now()
    const doc = parseYaml(lines.join("\n"), null)
    expect(performance.now() - start).toBeLessThan(1000)
    expect(doc.diagnostics).toEqual([])
    const data = doc.data as Record<string, unknown[]>
    expect(data["z"]?.[0]).toBe(data["y"])
  })

  it("refuses an alias that contains itself", () => {
    const message = "Document is nested too deeply: an alias contains itself"
    expect(refused(() => parseYaml("&a [*a]\n", null))).toBe(message)
    expect(refused(() => parseYaml("a: &x\n  b: [1, *x]\n", null))).toBe(message)
    expect(new DocumentTooDeepError(Infinity).depth).toBe(Infinity)
  })

  it("measures shared and unshared values alike", () => {
    const shared = { a: [1] }
    const value = { x: shared, y: [shared, { z: shared }], s: "text" }
    expect(dataDepth(value, false)).toBe(5)
    expect(dataDepth(value, true)).toBe(5)
    expect(dataDepth("scalar", true)).toBe(0)
    expect(dataDepth(null, false)).toBe(0)
    expect(dataDepth([], true)).toBe(1)
  })
})
