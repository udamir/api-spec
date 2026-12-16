import { describe, expect, it } from "vite-plus/test"
import { lowerPath } from "../../../src/convert/paths/lower.ts"

const pattern = (expression: string) => {
  const lowered = lowerPath(expression)
  return "path" in lowered ? lowered.path : lowered.failure
}

describe("lowerPath", () => {
  it("lowers members, wildcards, recursive descent and unions", () => {
    expect(pattern("$")).toEqual({ pattern: "/", when: [], keys: false })
    expect(pattern("$.info.contact")).toEqual({ pattern: "/info/contact", when: [], keys: false })
    expect(pattern("$.paths[*][get,put]")).toEqual({ pattern: "/paths/*/{get,put}", when: [], keys: false })
    expect(pattern("$.paths[*]['get','put']")).toEqual({ pattern: "/paths/*/{get,put}", when: [], keys: false })
    expect(pattern("$..[..].a")).toEqual({ pattern: "/**/a", when: [], keys: false })
    expect(pattern("$..parameters..schema")).toEqual({ pattern: "/**/parameters/**/schema", when: [], keys: false })
    expect(pattern("$.paths['/pets/{id}']")).toEqual({ pattern: "/paths/~1pets~1{id}", when: [], keys: false })
  })

  it("lowers a filter on the last step and `~` at the end", () => {
    expect(pattern("$.paths[*][?(@.deprecated)]")).toEqual({
      pattern: "/paths/*/*",
      when: [{ field: "deprecated", truthy: true }],
      keys: false,
    })
    expect(pattern("$.paths[*][?(@.deprecated)]~")).toEqual({
      pattern: "/paths/*/*",
      when: [{ field: "deprecated", truthy: true }],
      keys: true,
    })
    expect(pattern("$.paths[*]~")).toEqual({ pattern: "/paths/*", when: [], keys: true })
  })

  it("fails on what a pattern cannot hold", () => {
    expect(pattern("$.paths[?(@.x)].get")).toContain("a filter before the last step")
    expect(pattern("$.paths~.get")).toContain(`"~" before the last step`)
    expect(pattern("$.paths^")).toContain(`the parent selector "^"`)
    expect(pattern("$.tags[0:2]")).toContain(`the slice "[0:2]"`)
    expect(pattern("$.tags[(@.length-1)]")).toContain("the script expression")
    expect(pattern("$.info[?(@.a > 1)]")).toContain(`the operator ">"`)
    expect(pattern("$..*@string()")).toContain("the type selector")
    expect(pattern("$.paths['{a}']")).toContain(`the member name "{a}"`)
    expect(pattern("$.paths['a','{b}']")).toContain("the union")
    expect(pattern("info")).toContain(`does not start at the root "$"`)
    expect(pattern("$.a[?(@.x)")).toContain(`the unclosed filter "?(@"`)
  })
})
