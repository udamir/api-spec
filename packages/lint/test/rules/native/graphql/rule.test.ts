import { describe, expect, it } from "vite-plus/test"
import { reportsOf } from "../../graphql.ts"
import { graphqlRules } from "../../../../src/rules/native/graphql/index.ts"
import { booleanOption, enumOption, objectOption, stringsOption } from "../../../../src/rules/native/graphql/rule.ts"

describe("GraphQL rule shell", () => {
  it("has the 33 rules, each for GraphAPI documents under both profiles", () => {
    expect(Object.keys(graphqlRules)).toHaveLength(33)
    for (const implementation of Object.values(graphqlRules)) {
      expect(implementation.profiles).toEqual(["native", "graphql-eslint"])
      expect(implementation.families).toEqual(["graphapi"])
    }
  })

  it("builds an IR rule whose tree rule visits the GraphAPI root", () => {
    const rule = graphqlRules["no-typename-prefix"]?.create({ profile: "native", options: {}, facets: [null] })
    expect(rule).toMatchObject({ type: "native", name: "no-typename-prefix", families: ["graphapi"], on: [] })
    expect(rule?.tree).toMatchObject({ kinds: ["gql:Document"], families: ["graphapi"] })
    expect(rule?.documentationUrl).toBe("https://the-guild.dev/graphql/eslint/rules/no-typename-prefix")
  })

  it("reports nothing for a document without GraphQL facts", () => {
    const rule = graphqlRules["no-typename-prefix"]?.create({ profile: "native", options: {}, facets: [null] })
    const reports: unknown[] = []
    rule?.tree?.visit?.(undefined as never, { report: (report: unknown) => reports.push(report) } as never)
    expect(reports).toEqual([])
  })

  it("reads options", async () => {
    expect(booleanOption("r", {}, "a", true)).toBe(true)
    expect(() => booleanOption("r", { a: 1 }, "a", true)).toThrow('"r" options: "a" must be a boolean')
    expect(stringsOption("r", {}, "a")).toBeUndefined()
    expect(enumOption("r", { a: "x" }, "a", ["x", "y"])).toBe("x")
    expect(objectOption("r", { a: {} }, "a")).toEqual({})
    expect(await reportsOf("input-name", "type Mutation { a(b: Int): Int }", {}, "native")).toHaveLength(1)
  })
})
