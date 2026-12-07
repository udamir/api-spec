import { describe, expect, it } from "vite-plus/test"
import { loadCatalog } from "../../../src/rules/catalog/load.ts"

describe("loadCatalog", () => {
  it("reads the catalog data on first use, each part once", async () => {
    const catalog = await loadCatalog()
    expect(catalog.rules.size).toBe(191 + 384 + 33)
    expect(
      [...catalog.rules.values()].filter((rule) => rule.status === "core" && rule.families[0] !== "proto"),
    ).toHaveLength(138 + 33)
    expect(catalog.notRules).toHaveLength(10)
    expect(catalog.outOfScope).toHaveLength(10)
    expect((await loadCatalog(["graphql"])).rules.get("known-type-names")?.families).toEqual(["graphapi"])
    const proto = await loadCatalog(["proto"])
    expect(proto.rules.size).toBe(384)
    expect(proto.rules.get("protoapi-field-lower-snake-case")).toBe(
      catalog.rules.get("protoapi-field-lower-snake-case"),
    )
  })
})
