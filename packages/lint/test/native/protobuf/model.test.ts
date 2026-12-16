import { describe, expect, it } from "vite-plus/test"
import type { NodeView, ParentView } from "../../../src/core/index.ts"
import {
  definitionOf,
  definitions,
  messageTitle,
  namesUsed,
  protoFile,
  protoFiles,
  qualifiedFieldName,
  referencedName,
  simpleName,
  titleOf,
} from "../../../src/native/protobuf/model.ts"

const message = (value: unknown, key = "pets.v1.Pet"): ParentView => ({
  value,
  key,
  kind: "proto:Message",
  labels: [],
  path: [],
  reference: false,
  parent: () => undefined,
})

const field = (key: string, parent: ParentView | undefined): NodeView =>
  ({ key, value: {}, parent: () => parent }) as unknown as NodeView

describe("protobuf model", () => {
  it("reads file entries, tolerating missing and malformed members", () => {
    expect(
      protoFile("a.proto", { package: "a.v1", imports: ["b.proto", 3], importFlags: { "b.proto": "weak" } }),
    ).toEqual({
      path: "a.proto",
      package: "a.v1",
      imports: ["b.proto"],
      importFlags: { "b.proto": "weak" },
      options: {},
    })
    expect(protoFile("a.proto", null)).toEqual({
      path: "a.proto",
      package: undefined,
      imports: [],
      importFlags: {},
      options: {},
    })
    expect(protoFiles({}).length).toBe(0)
    expect(protoFiles({ files: { "a.proto": { options: { go_package: "a" } } } })[0]?.options).toEqual({
      go_package: "a",
    })
  })

  it("lists definitions with a declaring file", () => {
    const root = {
      components: {
        messages: { "a.Pet": { file: "a.proto" }, "a.NoFile": {} },
        enums: { "a.Size": { file: "a.proto" } },
        extensions: { "a.ext": { file: "b.proto" } },
      },
      services: { "a.S": { file: "a.proto" }, "a.Bad": "x" },
    }
    expect([...definitions(root).keys()]).toEqual(["a.Pet", "a.Size", "a.ext", "a.S"])
    expect(definitions({}).size).toBe(0)
  })

  it("collects references, extended messages and option keys at any depth", () => {
    const value = {
      properties: { a: { $ref: "#/components/messages/a.Tag" }, b: { items: { $ref: "#/components/enums/a.Size" } } },
      extendee: "a.Base",
      options: { "a.rule": { nested: { options: { "a.inner": 1 } } }, deprecated: true },
      list: [{ $ref: 5 }, { extendee: 1 }, { options: [1] }],
    }
    expect([...namesUsed(value)].sort()).toEqual(["a.Base", "a.Size", "a.Tag", "a.inner", "a.rule", "deprecated"])
    expect(namesUsed("x").size).toBe(0)
  })

  it("finds the definition of a name or of its longest dotted prefix", () => {
    const known = new Map([
      ["a.rule", { file: "r.proto", value: {} }],
      ["a", { file: "x.proto", value: {} }],
    ])
    expect(definitionOf("a.rule", known)?.file).toBe("r.proto")
    expect(definitionOf("a.rule.pattern.sub", known)?.file).toBe("r.proto")
    expect(definitionOf("a.other", known)?.file).toBe("x.proto")
    expect(definitionOf("b.rule", known)).toBeUndefined()
    expect(definitionOf("", known)).toBeUndefined()
  })

  it("splits names", () => {
    expect(referencedName("#/components/messages/a.v1.Pet")).toBe("a.v1.Pet")
    expect(simpleName("a.v1.Pet.Tag")).toBe("Tag")
    expect(simpleName("Pet")).toBe("Pet")
  })

  it("names definitions and fields by their title, else their key", () => {
    expect(titleOf({ key: "a.Pet", value: { title: "Pet" } } as unknown as NodeView)).toBe("Pet")
    expect(titleOf({ key: "a.Pet", value: {} } as unknown as NodeView)).toBe("a.Pet")
    expect(qualifiedFieldName(field("name", message({ title: "Pet" })))).toBe("Pet.name")
    expect(messageTitle(field("name", message({})))).toBe("pets.v1.Pet")
    expect(messageTitle(field("name", undefined))).toBe("undefined")
  })
})
