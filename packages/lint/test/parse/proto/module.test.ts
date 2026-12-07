import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vite-plus/test"
import { memoryProtoIO } from "../../../src/parse/proto/io.ts"
import { importPathOf, loadProtoModule, loadProtoModules } from "../../../src/parse/proto/module.ts"
import { findProtoModules } from "../../../src/parse/proto/modules.ts"

const PET = [
  'syntax = "proto3";', // 0
  "", // 1
  "// buf:lint:ignore PACKAGE_VERSION_SUFFIX", // 2
  "package shop.v1;", // 3
  "", // 4
  'import "money/v1/money.proto";', // 5
  'import "google/protobuf/empty.proto";', // 6
  "", // 7
  "// A pet.", // 8
  "// buf:lint:ignore MESSAGE_PASCAL_CASE", // 9
  "message pet {", // 10
  "  // buf:lint:ignore FIELD_LOWER_SNAKE_CASE", // 11
  "  string Name = 1;", // 12
  "  // fast-lint:ignore protoapi-field-description", // 13
  "  money.v1.Money price = 2;", // 14
  "  message Inner {}", // 15
  "}", // 16
  "", // 17
  "service PetService {", // 18
  "  rpc GetPet(google.protobuf.Empty) returns (pet);", // 19
  "}", // 20
].join("\n")

const MONEY = 'syntax = "proto3";\npackage money.v1;\n// Money.\nmessage Money { string currency = 1; }\n'

const workspace = (bufYaml: string) =>
  memoryProtoIO({
    "/w/buf.yaml": bufYaml,
    "/w/api/shop/v1/pet.proto": PET,
    "/w/common/money/v1/money.proto": MONEY,
  })

const V2 = "version: v2\nmodules:\n  - path: api\n  - path: common\n"

describe("loadProtoModule", () => {
  it("builds the module's own files, resolves imports from the workspace and the bundle", async () => {
    const io = workspace(V2)
    const [api] = await findProtoModules("/w/api", io)
    const doc = await loadProtoModule(api!, { io })
    expect(doc.ownFiles).toEqual(["/w/api/shop/v1/pet.proto"])
    expect(doc.source).toBe("/w/api/shop/v1/pet.proto")
    expect([...doc.files]).toEqual([
      ["shop/v1/pet.proto", "/w/api/shop/v1/pet.proto"],
      ["money/v1/money.proto", "/w/common/money/v1/money.proto"],
    ])
    expect(doc.isOwnSource("/w/api/shop/v1/pet.proto")).toBe(true)
    expect(doc.isOwnSource("/w/common/money/v1/money.proto")).toBe(false)
    expect(doc.isOwnSource(null)).toBe(false)
    expect(doc.isOwnSource(undefined)).toBe(false)
    expect(doc.diagnostics).toEqual([])
    expect(doc.index.hasRefs).toBe(true)
    expect(doc.lint).toEqual({ version: "v2", allowCommentIgnores: true })
    expect(Object.keys((doc.data as { components: { messages: object } }).components.messages)).toContain(
      "money.v1.Money",
    )
  })

  it("locates elements in the file that defines them, with UTF-16 columns", async () => {
    const io = workspace(V2)
    const [api] = await findProtoModules("/w/api", io)
    const doc = await loadProtoModule(api!, { io })
    const message = ["components", "messages", "shop.v1.pet"]
    expect(doc.locate(message, false)).toEqual({
      source: "/w/api/shop/v1/pet.proto",
      range: { start: { line: 10, character: 0 }, end: { line: 16, character: 1 } },
    })
    expect(doc.locate([...message, "properties", "Name", "description"], false)).toBeUndefined()
    expect(doc.locate([...message, "properties", "Name", "description"], true)?.range.start).toEqual({
      line: 12,
      character: 2,
    })
    expect(doc.locate([...message, "properties", "price", "$ref"], true)?.range).toEqual({
      start: { line: 14, character: 2 },
      end: { line: 14, character: 16 },
    })
    const method = ["services", "shop.v1.PetService", "methods", "GetPet"]
    expect(doc.locate([...method, "response", "schema", "$ref"], true)?.range.start).toEqual({
      line: 19,
      character: 45,
    })
    expect(doc.locate(["components", "messages", "money.v1.Money"], false)?.source).toBe(
      "/w/common/money/v1/money.proto",
    )
    expect(doc.locate(["components", "messages", "google.protobuf.Empty"], false)?.source).toBe(
      "google/protobuf/empty.proto",
    )
    expect(doc.locate(["nowhere"], true)).toBeUndefined()
    expect(doc.locate([...message, "items", "$ref"], true)?.range.start).toEqual({ line: 10, character: 0 })
  })

  it("turns leading ignore comments into directives and removes them from descriptions", async () => {
    const io = workspace(V2)
    const [api] = await findProtoModules("/w/api", io)
    const doc = await loadProtoModule(api!, { io })
    expect(doc.directives).toEqual([
      { path: ["files", "shop/v1/pet.proto", "package"], rules: ["PACKAGE_VERSION_SUFFIX"], cascade: true },
      { path: ["components", "messages", "shop.v1.pet"], rules: ["MESSAGE_PASCAL_CASE"], cascade: true },
      { path: ["components", "messages", "shop.v1.pet.Inner"], rules: ["MESSAGE_PASCAL_CASE"], cascade: true },
      {
        path: ["components", "messages", "shop.v1.pet", "properties", "Name"],
        rules: ["FIELD_LOWER_SNAKE_CASE"],
        cascade: true,
      },
      {
        path: ["components", "messages", "shop.v1.pet", "properties", "price"],
        rules: ["protoapi-field-description"],
        cascade: true,
      },
    ])
    const pet = (
      doc.data as {
        components: {
          messages: Record<string, { description?: string; properties: Record<string, { description?: string }> }>
        }
      }
    ).components.messages["shop.v1.pet"]
    expect(pet?.description).toBe("A pet.")
    expect(pet?.properties["Name"]?.description).toBeUndefined()
  })

  it("loads every module of an input", async () => {
    const io = workspace(V2)
    const documents = await loadProtoModules("/w", { io })
    expect(documents.map((doc) => doc.ownFiles)).toEqual([
      ["/w/api/shop/v1/pet.proto"],
      ["/w/common/money/v1/money.proto"],
    ])
  })

  it("keeps only fast-lint directives when buf comment ignores are not allowed", async () => {
    const io = workspace(
      "version: v2\nmodules:\n  - path: api\n    lint:\n      disallow_comment_ignores: true\n  - path: common\n",
    )
    const [api] = await findProtoModules("/w/api", io)
    const doc = await loadProtoModule(api!, { io, imports: "referenced" })
    expect(doc.directives.map((directive) => directive.rules)).toEqual([["protoapi-field-description"]])
  })

  it("reports build issues at their file and line", async () => {
    const io = memoryProtoIO({
      "/b/bad.proto":
        'syntax = "proto3";\npackage bad.v1;\nimport "does/not/exist.proto";\nmessage Thing {\n  Unknown kind = 1;\n  string name = 2;\n  string title = 2;\n  // @Minimum lots\n  int32 size = 3;\n}\n',
      "/b/broken.proto": 'syntax = "proto3";\npackage broken.v1;\nmessage Oops {\n  string name = ;\n}\n',
    })
    const [module] = await findProtoModules("/b", io)
    const doc = await loadProtoModule(module!, { io })
    const found = doc.diagnostics
      .map((d) => `${d.code} ${d.severity} ${d.source}:${d.range.start.line + 1} ${d.message}`)
      .sort()
    expect(found).toEqual([
      'parser 0 /b/broken.proto:4 expected integer literal, got ";"',
      'protoapi-build 0 /b/bad.proto:3 import "does/not/exist.proto" not found',
      "protoapi-build 0 /b/bad.proto:5 unresolved type: Unknown is not defined",
      "protoapi-build 0 /b/bad.proto:7 field number 2 is used by name and title",
      "protoapi-build 1 /b/bad.proto:9 invalid comment tag @Minimum lots: a finite decimal number is expected (field size)",
    ])
  })

  it("reads the file system by default", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fast-lint-module-"))
    try {
      mkdirSync(join(dir, "a", "v1"), { recursive: true })
      writeFileSync(join(dir, "a", "v1", "a.proto"), 'syntax = "proto3";\npackage a.v1;\nmessage A {}\n')
      const [module] = await findProtoModules(dir)
      const doc = await loadProtoModule(module!)
      expect(doc.ownFiles).toEqual([join(dir, "a", "v1", "a.proto")])
      expect([...doc.files.keys()]).toEqual(["a/v1/a.proto"])
    } finally {
      rmSync(dir, { recursive: true })
    }
  })

  it("fails for an own file it cannot read, and names a file outside every root by its name", async () => {
    await expect(
      loadProtoModule(
        { directory: "/n", roots: ["/n"], files: ["/n/gone.proto"], importPaths: [] },
        { io: memoryProtoIO({}) },
      ),
    ).rejects.toThrow("Cannot read /n/gone.proto")
    expect(importPathOf("/a/b/c.proto", ["/x"])).toBe("c.proto")
    expect(importPathOf("/a/b/c.proto", ["/a", "/a/b"])).toBe("c.proto")
  })
})
