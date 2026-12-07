// The helpers the GraphQL rules share: locations, names and the schema view, on what the rules' tests do not reach.

import { describe, expect, it } from "vite-plus/test"
import { factsOf } from "../../graphql.ts"
import { nodeRange, tokenRange } from "../../../../src/rules/native/graphql/locations.ts"
import { displayNodeName, getNodeName, typeName } from "../../../../src/rules/native/graphql/names.ts"
import {
  argumentsOf,
  fieldsOf,
  interfacesOf,
  isNode,
  isTypeNode,
  member,
  parentOf,
  valuesOf,
} from "../../../../src/rules/native/graphql/nodes.ts"
import { schemaOf } from "../../../../src/rules/native/graphql/schema.ts"

describe("GraphQL rule helpers", () => {
  it("locates the document from its first character", async () => {
    const facts = await factsOf("type Query { a: Int }")
    expect(nodeRange(facts.document)).toEqual({ start: { line: 0, character: 0 }, end: { line: 0, character: 21 } })
    const token = facts.document.loc?.startToken.next
    expect(token === null || token === undefined ? undefined : tokenRange(token)).toEqual({
      start: { line: 0, character: 0 },
      end: { line: 0, character: 4 },
    })
  })

  it("names nodes as graphql-eslint does", async () => {
    const facts = await factsOf("type Query { a: Int }")
    const name = { kind: "Name", value: "x" }
    expect(displayNodeName({ kind: "Other", name } as never)).toBe('undefined "x"')
    expect(getNodeName(facts, undefined)).toBe("")
    expect(typeName(undefined)).toBe("")
  })

  it("gives no members for kinds without them", () => {
    const scalar = { kind: "ScalarTypeDefinition" }
    expect([fieldsOf(scalar), valuesOf(scalar), interfacesOf(scalar), argumentsOf(scalar)]).toEqual([[], [], [], []])
    expect([isNode(undefined), isNode(null), isNode(1), isNode({ kind: 1 }), isTypeNode(undefined)]).toEqual([
      false,
      false,
      false,
      false,
      false,
    ])
    expect(member("text", "length")).toBeUndefined()
  })

  it("gives the document as its own parent", async () => {
    const facts = await factsOf("type Query { a: Int }")
    expect(parentOf(facts, facts.document)).toBe(facts.document)
  })

  it("reads the schema", async () => {
    const schema = schemaOf(await factsOf("type Query { a: Int }"))
    expect(schema.fields("Nope")).toEqual([])
    expect(schema.kind("Nope")).toBeUndefined()
    expect(schema.kind("String")).toBe("Scalar")
  })
})
