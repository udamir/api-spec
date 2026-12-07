import { describe, expect, it } from "vite-plus/test"
import { treeOf, versionOf } from "../../../../src/rules/native/schema/document-schema-trees.ts"

describe("document-schema's Arazzo trees", () => {
  it("detects the versions as Redocly does", () => {
    expect(versionOf({ arazzo: "1.0.1" })).toBe("arazzo1")
    expect(versionOf({ arazzo: "1.1.0" })).toBe("arazzo1_1")
    expect(versionOf({ arazzo: "1.2.0" })).toBeUndefined()
    expect(versionOf({ asyncapi: "4.0.0", arazzo: "1.0.1" })).toBeUndefined()
  })

  it("link both trees", () => {
    expect(treeOf("arazzo1", true).Root.name).toBe("Root")
    expect(Object.keys(treeOf("arazzo1_1", false).Root.properties)).toContain("$self")
  })
})
