import { describe, expect, it } from "vite-plus/test"
import { enumeration, message, method, protoDoc } from "../proto/helpers.ts"
import { protoIndex, refName } from "../../../src/rules/buf/model.ts"

describe("protoIndex", () => {
  const doc = protoDoc({
    files: {
      "a.proto": { syntax: "proto3", package: "a", imports: ["b.proto", 3], importFlags: { "b.proto": "public" } },
      "b.proto": { bundled: true },
      "c.proto": "not a file",
    },
    services: { "a.S": { title: "S", file: "a.proto", methods: { Get: method("a.Req", "a.Res"), Bad: {} } } },
    messages: {
      "a.M": message("a.proto", { id: { number: 1, type: "int64" } }, { title: "M", oneofs: { kind: {} } }),
      "a.M.N": message("a.proto"),
    },
    enums: { "a.E": { ...enumeration("a.proto", { A: 0 }), values: { A: { number: 0 }, B: {} } } },
    extensions: { "a.ext": { title: "ext", extendee: "a.M", number: 100, type: "string" } },
  })

  it("lists every element with its path, short name and file", () => {
    const index = protoIndex(doc)
    expect(index.files.map((file) => [file.name, file.package, file.imports, file.bundled])).toEqual([
      ["a.proto", "a", ["b.proto"], false],
      ["b.proto", "", [], true],
    ])
    expect(index.services.map((s) => [s.name, s.path, s.file])).toEqual([["S", ["services", "a.S"], "a.proto"]])
    expect(index.methods.map((m) => [m.name, m.service, m.request, m.response])).toEqual([
      ["Get", "S", "a.Req", "a.Res"],
      ["Bad", "S", "", ""],
    ])
    expect(index.messages.map((m) => [m.name, m.path])).toEqual([
      ["M", ["components", "messages", "a.M"]],
      ["N", ["components", "messages", "a.M.N"]],
    ])
    expect(index.fields.map((f) => [f.name, f.path, f.file])).toEqual([
      ["id", ["components", "messages", "a.M", "properties", "id"], "a.proto"],
      ["ext", ["components", "extensions", "a.ext"], ""],
    ])
    expect(index.oneofs.map((o) => o.path)).toEqual([["components", "messages", "a.M", "oneofs", "kind"]])
    expect(index.values.map((v) => [v.name, v.number, v.enumName])).toEqual([
      ["A", 0, "E"],
      ["B", undefined, "E"],
    ])
    expect([...index.declaredIn]).toEqual([
      ["a.M", "a.proto"],
      ["a.M.N", "a.proto"],
      ["a.E", "a.proto"],
      ["a.ext", ""],
    ])
  })

  it("is cached per document", () => {
    expect(protoIndex(doc)).toBe(protoIndex(doc))
  })

  it("is empty for anything but an object", () => {
    expect(protoIndex("x").files).toEqual([])
    expect(protoIndex(null).messages).toEqual([])
  })
})

describe("refName", () => {
  it("is the last pointer token", () => {
    expect(refName("#/components/messages/a.B")).toBe("a.B")
    expect(refName(undefined)).toBe("")
  })
})
