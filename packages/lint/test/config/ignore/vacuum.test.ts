import { loadCatalog } from "../../../src/rules/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { parseIgnoreFile } from "../../../src/config/ignore/index.ts"
import { isVacuumIgnore, vacuumEntries, vacuumPath } from "../../../src/config/ignore/vacuum.ts"

describe("vacuum's ignore files", () => {
  it("vacuumPath: vacuum's result paths", () => {
    expect(vacuumPath("$")).toEqual([])
    expect(vacuumPath("$.paths['/pets'].get.responses['200']")).toEqual(["paths", "/pets", "get", "responses", "200"])
    expect(vacuumPath('$.a["b\\"c"][2]')).toEqual(["a", 'b"c', 2])
    expect(vacuumPath("$['it\\'s']")).toEqual(["it's"])
    expect(vacuumPath("$..a")).toBeUndefined()
    expect(vacuumPath("paths")).toBeUndefined()
  })

  it("isVacuumIgnore: rule ids mapped to lists", () => {
    expect(isVacuumIgnore({ "operation-tags": ["$.paths"] })).toBe(true)
    expect(isVacuumIgnore({ "a.yaml": { rule: ["#/"] } })).toBe(false)
    expect(isVacuumIgnore({})).toBe(false)
    expect(isVacuumIgnore(["a"])).toBe(false)
  })

  it("vacuumEntries notes what is not a path", () => {
    const notes: string[] = []
    expect(vacuumEntries({ r: ["$.a", 1, "$..b"], s: "x" }, notes)).toEqual([
      { rule: "r", expression: "$.a", path: ["a"] },
    ])
    expect(notes).toEqual([
      "rule 'r': 1 is not a path vacuum writes: ignored",
      `rule 'r': "$..b" is not a path vacuum writes: ignored`,
    ])
    expect(vacuumEntries(null, [])).toEqual([])
  })

  it("parseIgnoreFile: entries for every source, rule ids through vacuum's aliases", async () => {
    const file = await parseIgnoreFile("/r/ignore.yaml", "operation-tags:\n  - \"$.paths['/a'].get\"\n", {
      catalog: await loadCatalog(),
    })
    expect(file.format).toBe("vacuum")
    expect(file.entries).toEqual([
      {
        ignoreFile: "/r/ignore.yaml",
        file: "*",
        source: "*",
        rule: "operation-tags",
        pointer: "$.paths['/a'].get",
        suppression: { anySource: true, path: ["paths", "/a", "get"], rules: ["operation-tags"] },
      },
    ])
  })
})
