import { describe, expect, it } from "vite-plus/test"
import { builtinTree, type EngineTree } from "../../../../src/kinds/index.ts"
import { memberName, objectName } from "../../../../src/native/asyncapi/structure/subjects.ts"

const tree = builtinTree("asyncapi 3.0") as EngineTree
const root = { info: { title: "t" }, components: { messageTraits: { t: {} } }, tags: [{ name: "a" }], x: { y: 1 } }

describe("structure subjects", () => {
  it("names objects by kind in sentence case, else by key", () => {
    expect(objectName(tree, root, [])).toBe("Document")
    expect(objectName(tree, root, ["info"])).toBe("Info")
    expect(objectName(tree, root, ["components", "messageTraits", "t"])).toBe("Message trait")
    expect(objectName(tree, root, ["x"])).toBe('"x"')
  })

  it("names values as members or items of their object", () => {
    expect(memberName(tree, root, [])).toBe("Document")
    expect(memberName(tree, root, ["info", "title"])).toBe('Member "title" of Info')
    expect(memberName(tree, root, ["tags", 0])).toBe('Item 0 of "tags"')
  })
})
