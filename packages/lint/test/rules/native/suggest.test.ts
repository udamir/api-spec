import { describe, expect, it } from "vite-plus/test"
import { suggestionsFor } from "../../../src/rules/native/suggest.ts"

describe("suggestionsFor", () => {
  it("gives the names within three edits, closest first, all of them for null and none for other values", () => {
    expect(suggestionsFor("descriptio", ["summary", "description", "descriptions", "x"])).toEqual([
      "description",
      "descriptions",
    ])
    expect(suggestionsFor("abc", ["abd", "abc", "zzzzzz"])).toEqual(["abc", "abd"])
    expect(suggestionsFor(null, ["a", "b"])).toEqual(["a", "b"])
    expect(suggestionsFor(1, ["1"])).toEqual([])
  })
})
