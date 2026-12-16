import { describe, expect, it } from "vite-plus/test"
import { RuleIndex } from "../../src/report/rules.ts"
import { result } from "./cases.ts"

describe("RuleIndex", () => {
  const index = new RuleIndex([
    { name: "a", documentationUrl: "https://a" },
    { name: "a", documentationUrl: "https://ignored" },
    { name: "b", rulesetDocumentationUrl: "https://set" },
    { name: "a", tool: "t", description: "tool rule" },
    { name: "c" },
  ])

  it("looks rules up by tool and name, the first entry winning", () => {
    expect(index.get(undefined, "a")?.documentationUrl).toBe("https://a")
    expect(index.of(result("a", "m", 0, { tool: "t" }))?.description).toBe("tool rule")
    expect(index.get("t", "b")).toBeUndefined()
  })

  it("links a result to its own URL, its rule's URL or the rule set's anchor", () => {
    expect(index.link(result("a", "m", 0, { documentationUrl: "https://own" }))).toBe("https://own")
    expect(index.link(result("a", "m", 0))).toBe("https://a")
    expect(index.link(result("b", "m", 0))).toBe("https://set#b")
    expect(index.link(result("c", "m", 0))).toBeUndefined()
    expect(index.link(result("z", "m", 0))).toBeUndefined()
    expect(new RuleIndex(undefined).link(result("a", "m", 0))).toBeUndefined()
  })
})
