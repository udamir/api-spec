import { describe, expect, it } from "vite-plus/test"
import { componentUsage, referenceSites } from "../../../../src/native/shared/references/index.ts"

const DOCUMENT = {
  paths: { "/pets": { get: { responses: { 200: { $ref: "#/components/responses/Pets" } } } } },
  components: {
    responses: { Pets: { content: { a: { schema: { $ref: "#/components/schemas/Pet/properties/id" } } } } },
    schemas: {
      Pet: { properties: { id: { type: "string" }, parent: { $ref: "#/components/schemas/Pet" } } },
      Tree: { properties: { child: { $ref: "#/components/schemas/Tree" } } },
      Remote: { $ref: "other.yaml#/Pet" },
    },
    parameters: [],
  },
}

describe("references", () => {
  it("lists every $ref site with its local target", () => {
    expect(referenceSites(DOCUMENT)).toEqual([
      {
        path: ["paths", "/pets", "get", "responses", "200"],
        ref: "#/components/responses/Pets",
        target: ["components", "responses", "Pets"],
      },
      {
        path: ["components", "responses", "Pets", "content", "a", "schema"],
        ref: "#/components/schemas/Pet/properties/id",
        target: ["components", "schemas", "Pet", "properties", "id"],
      },
      {
        path: ["components", "schemas", "Pet", "properties", "parent"],
        ref: "#/components/schemas/Pet",
        target: ["components", "schemas", "Pet"],
      },
      {
        path: ["components", "schemas", "Tree", "properties", "child"],
        ref: "#/components/schemas/Tree",
        target: ["components", "schemas", "Tree"],
      },
      { path: ["components", "schemas", "Remote"], ref: "other.yaml#/Pet", target: undefined },
    ])
  })

  it("visits a value reached twice once", () => {
    const shared: Record<string, unknown> = { $ref: "#/a" }
    shared["self"] = shared
    expect(referenceSites({ a: shared, b: shared })).toHaveLength(1)
  })

  it("counts references to components from outside them", () => {
    const sections = [["components", "responses"], ["components", "schemas"], ["components", "parameters"], ["none"]]
    expect(componentUsage(DOCUMENT, sections).map((usage) => [usage.name, usage.references])).toEqual([
      ["Pets", 1],
      ["Pet", 1],
      ["Tree", 0],
      ["Remote", 0],
    ])
    expect(componentUsage(DOCUMENT, [["components", "schemas"]])[0]?.path).toEqual(["components", "schemas", "Pet"])
  })
})
