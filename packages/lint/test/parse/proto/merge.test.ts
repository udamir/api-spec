// Chunks that could disagree with one build are not merged: the module is built in one piece instead, so it gives
// the same document and issues either way.

import { describe, expect, it } from "vite-plus/test"
import { expectSame, loadBoth } from "../chunk-helpers.ts"
import type { ChunkOutput } from "../../../src/parse/proto/chunk.ts"
import { mergeChunks } from "../../../src/parse/proto/merge.ts"
import { packSourceMap } from "../../../src/parse/proto/packed-map.ts"

const proto = (pkg: string, body: string, imports: readonly string[] = []): string =>
  [`syntax = "proto3";`, `package ${pkg};`, ...imports.map((path) => `import "${path}";`), body].join("\n")

const DESCRIPTOR = ["google/protobuf/descriptor.proto"]

const cases: Record<string, Record<string, string>> = {
  "a name declared in two chunks": {
    "/m/x/x.proto": proto("dup", "message M {}"),
    "/m/y/y.proto": proto("dup", "message M {}"),
  },
  "enum values of one package in two chunks": {
    "/m/p/a.proto": proto("p", "enum A { X = 0; }"),
    "/m/p/b.proto": proto("p", "enum B { X = 0; }"),
  },
  "a message named like a package": {
    "/m/q/a.proto": proto("q", "message r {}"),
    "/m/q/r/b.proto": proto("q.r", "message S {}"),
  },
  "one extension number in two chunks": {
    "/m/e/a.proto": proto("e", "extend google.protobuf.FieldOptions { string a = 50001; }", DESCRIPTOR),
    "/m/e/b.proto": proto("e", "extend google.protobuf.FieldOptions { string b = 50001; }", DESCRIPTOR),
  },
  "a type that does not resolve": {
    "/m/u/a.proto": proto("u", "message A { Missing m = 1; }"),
    "/m/u/b.proto": proto("u", "message B {}"),
  },
}

describe("chunks that could disagree with one build", () => {
  for (const [name, files] of Object.entries(cases)) {
    it(`are built in one piece: ${name}`, async () => {
      const { single, chunked, calls } = await loadBoth(files)
      expect(calls).toBe(2)
      expectSame(chunked, single)
    })
  }
})

const output = (document: Record<string, unknown>, order: readonly string[]): ChunkOutput => ({
  document,
  issues: [],
  sourceMap: packSourceMap([]),
  read: [],
  directives: [],
  order,
})

describe("mergeChunks", () => {
  it("reports an issue several chunks found once", () => {
    const issue = { code: "invalid-tag" as const, message: "in a context file", file: "ctx.proto" }
    const outputs = [
      output({ files: { "a.proto": {} } }, ["a.proto"]),
      output({ files: { "b.proto": {} } }, ["b.proto"]),
    ]
    const merged = mergeChunks(
      [["a.proto"], ["b.proto"]],
      outputs.map((item) => ({ ...item, issues: [issue] })),
    )
    expect(merged?.issues).toEqual([issue])
  })

  it("keeps the members chunks have and orders shared elements without a location, top-level first", () => {
    const shared = {
      protoapi: "0.1",
      files: { "w.proto": { package: "w" }, "n.proto": {}, "b.proto": {} },
      components: {
        messages: { "x.NoFile": {} },
        enums: {
          "w.M.F": { file: "w.proto" },
          "w.E": { file: "w.proto" },
          "M.Nested": { file: "n.proto" },
          N: { file: "n.proto" },
        },
        extensions: { "w.ext": { file: "w.proto", number: 1 } },
      },
    }
    const merged = mergeChunks(
      [["a.proto"], ["b.proto"]],
      [
        output({ protoapi: "0.1", files: { "a.proto": {}, "w.proto": { package: "w" } }, extra: 1 }, [
          "w.proto",
          "a.proto",
        ]),
        output(shared, ["w.proto", "n.proto", "b.proto"]),
      ],
    )
    expect(merged?.document).toEqual({
      protoapi: "0.1",
      files: { "w.proto": { package: "w" }, "a.proto": {}, "n.proto": {}, "b.proto": {} },
      components: {
        messages: { "x.NoFile": {} },
        enums: {
          "w.E": { file: "w.proto" },
          "w.M.F": { file: "w.proto" },
          N: { file: "n.proto" },
          "M.Nested": { file: "n.proto" },
        },
        extensions: { "w.ext": { file: "w.proto", number: 1 } },
      },
      extra: 1,
    })
    expect(Object.keys((merged!.document["components"] as { enums: object }).enums)).toEqual([
      "w.E",
      "w.M.F",
      "N",
      "M.Nested",
    ])
  })
})
