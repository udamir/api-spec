import type { DocumentNode } from "graphql"
import { describe, expect, it } from "vite-plus/test"
import { graphqlLocations } from "../../../src/parse/graphql/locations.ts"

const loc = (start: number, end: number): { start: number; end: number } => ({ start, end })

describe("graphqlLocations", () => {
  it("reads nodes whose optional lists are absent, and skips what has no GraphAPI position", () => {
    // AST nodes as a host may build them by hand: no `fields`, `values`, `directives`, `arguments` lists
    const document = {
      kind: "Document",
      definitions: [
        { kind: "ObjectTypeDefinition", name: { value: "T" }, loc: loc(0, 1) },
        { kind: "InterfaceTypeDefinition", name: { value: "I" }, loc: loc(2, 3) },
        { kind: "EnumTypeDefinition", name: { value: "E" }, loc: loc(4, 5) },
        { kind: "UnionTypeDefinition", name: { value: "U" }, loc: loc(6, 7) },
        { kind: "InputObjectTypeDefinition", name: { value: "In" }, loc: loc(8, 9) },
        { kind: "DirectiveDefinition", name: { value: "d" }, loc: loc(10, 11) },
        { kind: "ObjectTypeDefinition", name: { value: "Query" }, loc: loc(12, 13) },
        { kind: "ScalarTypeDefinition", name: { value: "Mutation" }, loc: loc(14, 15) },
        { kind: "OperationDefinition", loc: loc(16, 17) },
        {
          kind: "InputObjectTypeDefinition",
          name: { value: "Subscription" },
          fields: [{ kind: "InputValueDefinition", name: { value: "x" } }],
        },
        { kind: "ScalarTypeDefinition", loc: loc(18, 19) },
      ],
    } as unknown as DocumentNode
    const roots = new Map([
      ["Query", ["query", "queries"] as const],
      ["Mutation", ["mutation", "mutations"] as const],
      ["Subscription", ["subscription", "subscriptions"] as const],
    ])
    const located = graphqlLocations("0123456789abcdefghij", document, roots)
    expect([...located.keys()]).toEqual([
      "",
      "/components/objects/T",
      "/components/interfaces/I",
      "/components/enums/E",
      "/components/unions/U",
      "/components/inputObjects/In",
      "/components/directives/d",
      "/rootTypes/query",
      "/rootTypes/mutation",
    ])
  })
})
