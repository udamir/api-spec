// Key ranges (`locateKey`, design 13 F2): the key of the member at a path, or with `closest` of its deepest existing
// ancestor, as Redocly's `getAstNodeByPointer(…, reportOnKey)` finds it; none for the root and array items.

import type { JsonPath, ParsedDocument } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { parseJson } from "../../src/parse/json.ts"
import { parseYaml } from "../../src/parse/yaml.ts"

/** `line:start-end` of the key range, `-` when there is none. */
const key = (document: ParsedDocument, path: JsonPath, closest = true): string => {
  const range = document.locateKey?.(path, closest)?.range
  return range === undefined ? "-" : `${range.start.line}:${range.start.character}-${range.end.character}`
}

const PATHS: readonly JsonPath[] = [[], ["a"], ["a", "b"], ["a", "c", 0], ["a", "zz"], ["a", "zz", "deeper"]]

describe("locateKey", () => {
  it("finds keys in YAML, also of null values and quoted keys", () => {
    const document = parseYaml("a:\n  b: 1\n  c:\n    - x\n  'q':\n", "/api/a.yaml")
    expect(PATHS.map((path) => key(document, path))).toEqual(["-", "0:0-1", "1:2-3", "-", "0:0-1", "0:0-1"])
    expect(key(document, ["a", "q"])).toBe("4:2-5")
    expect(key(document, ["a", "zz"], false)).toBe("-")
    expect(document.locateKey?.(["a"], true)?.source).toBe("/api/a.yaml")
  })

  it("finds keys in YAML members reached through merge keys and aliases", () => {
    const document = parseYaml("base: &b\n  x: 1\nuse:\n  <<: *b\n  y: 2\n", "/api/a.yaml")
    expect([key(document, ["use", "x"]), key(document, ["use", "y"])]).toEqual(["1:2-3", "4:2-3"])
  })

  it("has no keys in an empty YAML document", () => {
    expect(key(parseYaml("", "/api/a.yaml"), ["a"])).toBe("-")
  })

  it("finds quoted keys in JSON read by either parser", () => {
    const text = '{"a": {"b": 1, "c": [1]}}'
    for (const document of [parseJson(text, "/api/a.json"), parseYaml(text, "/api/a.yaml")])
      expect(PATHS.map((path) => key(document, path))).toEqual(["-", "0:1-4", "0:7-10", "-", "0:1-4", "0:1-4"])
    expect(key(parseJson(text, "/api/a.json"), ["a", "zz"], false)).toBe("-")
  })

  it("finds keys in JSON that JSON.parse rejects (the tolerant parse)", () => {
    const document = parseJson('{"a": {"b": 1,, "c": [1]}}', "/api/a.json")
    expect(PATHS.map((path) => key(document, path))).toEqual(["-", "0:1-4", "0:7-10", "-", "0:1-4", "0:1-4"])
    expect(key(document, ["a", "zz"], false)).toBe("-")
  })
})
