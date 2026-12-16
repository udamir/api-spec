import { describe, expect, it } from "vite-plus/test"
import { expectExamples, lintWith } from "../../support/lint-with.ts"
import { typeNamePascal } from "../../../../src/native/graphql/naming/type-name-pascal.ts"
import { lintRanges } from "../support.ts"

const yaml = (name: string) =>
  `graphapi: "1.0"\nqueries:\n  a:\n    $ref: "#/components/objects/${name}"\ncomponents:\n  objects:\n    ${name}:\n      title: ${name}\n      type: object\n      methods:\n        x: { type: Int }\n`

describe("type-name-pascal", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(typeNamePascal)
  })

  it("reports each definition of a type whose name is not PascalCase, not its extensions", async () => {
    const text =
      "schema { query: query_root }\ntype query_root { a: user }\ntype user { x: Int }\nextend type user { y: Int }\nscalar JSON2\n"
    expect(await lintWith(typeNamePascal, text)).toEqual([
      { code: "type-name-pascal", message: 'Type "query_root" is not PascalCase', path: "", severity: 1 },
      {
        code: "type-name-pascal",
        message: 'Type "user" is not PascalCase',
        path: "components.objects.user",
        severity: 1,
      },
    ])
  })

  it("points at the type's name", async () => {
    expect(await lintRanges(typeNamePascal, "type Query { a: user }\ntype user { x: Int }\n")).toEqual([
      {
        message: 'Type "user" is not PascalCase',
        path: "components.objects.user",
        range: { start: { line: 1, character: 5 }, end: { line: 1, character: 9 } },
      },
    ])
  })

  it("checks GraphAPI documents written as YAML", async () => {
    expect(await lintWith(typeNamePascal, yaml("user"), { file: "api.yaml" })).toEqual([
      {
        code: "type-name-pascal",
        message: 'Type "user" is not PascalCase',
        path: "components.objects.user",
        severity: 1,
      },
    ])
    expect(await lintWith(typeNamePascal, yaml("User"), { file: "api.yaml" })).toEqual([])
  })

  it("reports nothing on a schema with a syntax error", async () => {
    expect((await lintWith(typeNamePascal, "type user {")).map((result) => result.code)).toEqual(["parser"])
  })
})
