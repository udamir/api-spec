// The struct walk and its reference resolution run without recursion: chains of references and nesting far deeper
// than any stack are walked to the end, the same way every time.

import { describe, expect, it } from "vite-plus/test"
import { CHAIN_SHAPES, chainDocument } from "../../../support/deep-chains.ts"
import { walkStruct } from "../../../../src/rules/native/schema/document-schema-check.ts"
import { resolveTreeRef } from "../../../../src/rules/native/schema/document-schema-refs.ts"

const problemsOf = (root: unknown): string[] => {
  const found: string[] = []
  walkStruct(root, "oas3_0", true, (visit, problem) => found.push(`${visit.path.length} ${problem.message}`))
  return found
}

/** A schema nested `depth` levels through `properties`, built without recursion. */
const nested = (depth: number): Record<string, unknown> => {
  let schema: Record<string, unknown> = { type: "string", nullable: "no" }
  for (let i = 0; i < depth; i++) schema = { type: "object", properties: { a: schema } }
  return schema
}

describe("struct on documents deeper than the stack", () => {
  for (const shape of CHAIN_SHAPES)
    it(`walks a ${shape} of 20,000 references`, () => {
      const root = chainDocument(shape, 20_000)
      const first = problemsOf(root)
      expect(first).toEqual(problemsOf(chainDocument(shape, 20_000)))
      expect(first.length).toBeLessThan(10)
    })

  it("walks the siblings of a composed reference the target does not share", () => {
    const root = chainDocument("chain", 2)
    Object.assign(root, {
      components: {
        schemas: {
          A0: { $ref: "#/components/schemas/A1", type: "string", nullable: 1, properties: { x: { nullable: 1 } } },
          A1: { type: "string" },
        },
      },
    })
    // `type` is the target's own (not walked again); `properties` is walked at the reference's place
    expect(problemsOf(root)).toEqual(["5 Expected type `boolean` but got `integer`."])
  })

  it("walks nesting 20,000 levels deep", () => {
    const root = chainDocument("chain", 2)
    Object.assign(root, { components: { schemas: { A0: nested(20_000), A1: {} } } })
    expect(problemsOf(root)).toEqual([`${String(3 + 2 * 20_000)} Expected type \`boolean\` but got \`string\`.`])
  })

  it("resolves a chain of 20,000 references and keeps its first composed hop", () => {
    const root = chainDocument("chain", 20_000)
    expect(resolveTreeRef(root, { $ref: "#/components/schemas/A0" })?.path).toEqual(["components", "schemas", "A19999"])
    // a plain reference to a composed one: the composed one is the hop
    const composed = { a: { $ref: "#/b" }, b: { $ref: "#/c", x: 1 }, c: { y: 2 } }
    expect(resolveTreeRef(composed, { $ref: "#/a" })).toEqual({
      node: { y: 2 },
      path: ["c"],
      hop: { node: composed.b, path: ["b"] },
    })
    // a pointer through references on the way, twice
    const through = { a: { $ref: "#/b" }, b: { x: { $ref: "#/c" } }, c: { y: 3 } }
    expect(resolveTreeRef(through, { $ref: "#/a/x/y" })?.node).toBe(3)
  })
})
