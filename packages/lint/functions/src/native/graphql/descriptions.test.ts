import { describe, expect, it } from "vite-plus/test"
import { lintGraphql } from "../../../test/graphql.ts"

const SDL = `"""Schema"""
schema { query: Query }
"Query"
type Query {
  """Block"""
  a(
    "inline"
    x: Int
  ): Int
  # comment for b
  b: Int
  c: Int # trailing
  # eslint-disable-next-line
  d: Int

  # detached

  e: Int
  f(
    # arg comment
    y: Int
  ): Int
}
# comment before enum
enum E {
  # value comment
  A
  "B" B
}
"""Dir"""
directive @d(
  "arg" a: Int
) on FIELD_DEFINITION
type T implements I { id: ID }
interface I { id: ID }
input In { x: Int }
union U = T
scalar S
`

describe("description rules", () => {
  it("description-style: block by default, inline as configured", async () => {
    expect(await lintGraphql("description-style", SDL)).toMatchSnapshot()
    expect(await lintGraphql("description-style", SDL, { style: "inline" }, "native")).toMatchSnapshot()
    await expect(lintGraphql("description-style", SDL, { style: "other" })).rejects.toThrow(
      '"style" must be one of block, inline',
    )
  })

  it("no-hashtag-description: # comments right before a definition or member", async () => {
    expect(await lintGraphql("no-hashtag-description", SDL)).toMatchSnapshot()
    expect(await lintGraphql("no-hashtag-description", SDL, {}, "native")).toMatchSnapshot()
    expect(await lintGraphql("no-hashtag-description", "type Query { a: Int }\n# at the end")).toEqual([])
    expect(
      await lintGraphql(
        "no-hashtag-description",
        "interface I\n# before an extension\nextend interface I @d\nscalar\n# c\nX",
        {},
        "native",
      ),
    ).toMatchSnapshot()
    expect(await lintGraphql("no-hashtag-description", "query Q { a }\n# c\ntype Query { a: Int }")).toEqual([])
  })

  it("require-description: kinds, types, root fields and ignored selectors", async () => {
    expect(
      await lintGraphql("require-description", SDL, { types: true, DirectiveDefinition: true, rootField: true }),
    ).toMatchSnapshot()
    expect(
      await lintGraphql(
        "require-description",
        SDL,
        {
          types: true,
          InterfaceTypeDefinition: false,
          EnumValueDefinition: true,
          FieldDefinition: true,
          ignoredSelectors: ["[type=ObjectTypeDefinition][name.value=T]", "FieldDefinition[name.value=/^[ab]$/]"],
        },
        "native",
      ),
    ).toMatchSnapshot()
    expect(
      await lintGraphql("require-description", "type Query { a: Int }\ntype Mutation { b: Int }", { rootField: true }),
    ).toEqual([])
    await expect(lintGraphql("require-description", SDL, { Other: true })).rejects.toThrow(
      '"require-description" options: "Other" is not an option of this rule',
    )
    await expect(lintGraphql("require-description", SDL, { ignoredSelectors: ["Field > Name"] })).rejects.toThrow(
      'the selector "Field > Name" is not supported',
    )
  })
})
