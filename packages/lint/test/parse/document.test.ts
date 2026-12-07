import { createRequire } from "node:module"
import { describe, expect, it } from "vite-plus/test"
import { parseDocument, spectralParserFor } from "../../src/parse/document.ts"
import { LineIndex } from "../../src/parse/lines.ts"

const require = createRequire(import.meta.url)
const { lineForPosition } = require("@stoplight/yaml/lineForPosition") as {
  lineForPosition: (position: number, lines: number[]) => number
}

describe("parser choice", () => {
  it("parses every linted document as YAML and referenced documents by extension, as Spectral does", () => {
    expect(spectralParserFor("/a/api.json", false)).toBe("yaml")
    expect(spectralParserFor("/a/api.json", true)).toBe("json")
    expect(spectralParserFor("https://x.io/a.json/", true)).toBe("json")
    expect(spectralParserFor("C:\\a\\b.json", true)).toBe("json")
    expect(spectralParserFor("/a/b.JSON", true)).toBe("yaml")
    expect(spectralParserFor("https://x.io/a.json?x=1", true)).toBe("yaml")
    expect(spectralParserFor("/a/.json", true)).toBe("yaml")
    expect(spectralParserFor("/a/b", true)).toBe("yaml")
    expect(spectralParserFor(null, true)).toBe("yaml")
    expect(parseDocument('{"a": 1,}', "/x.json").parser).toBe("yaml")
    expect(parseDocument('{"a": 1,}', "/x.json", { referenced: true }).parser).toBe("json")
    expect(parseDocument("a: 1", "/x.yaml", { referenced: true }).data).toEqual({ a: 1 })
  })
})

describe("line indexes", () => {
  it("count lines as @stoplight/yaml does: only \\n ends a line", () => {
    for (const text of ["", "a", "a\n", "\n\n", "ab\ncd\r\nef\rg\n", "x\n\ny\nz"]) {
      const lines = new LineIndex(text)
      const lineMap = [...lines.starts.slice(1), text.length + 1]
      for (let offset = 0; offset <= text.length; offset++) {
        expect(lines.position(offset).line).toBe(lineForPosition(offset, lineMap))
      }
      expect(lines.lineMapEntry(lines.starts.length - 1)).toBe(text.length + 1)
      expect(lines.lineMapEntry(lines.starts.length)).toBeNaN()
    }
  })

  it("count \\r\\n and a lone \\r as line ends for JSON", () => {
    const lines = new LineIndex("a\r\nb\rc\nd", true)
    expect(lines.starts).toEqual([0, 3, 5, 7])
    expect(lines.range(3, 6)).toEqual({ start: { line: 1, character: 0 }, end: { line: 2, character: 1 } })
    expect(new LineIndex("a\nb", true).starts).toEqual([0, 2])
  })
})
