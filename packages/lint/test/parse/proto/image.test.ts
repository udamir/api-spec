import { readFileSync } from "node:fs"
import { describe, expect, it } from "vite-plus/test"
import { isImportExtension, loadBufImage } from "../../../src/parse/proto/image.ts"

// buf 1.75.0 `buf build api -o …` of test/fixtures/images/src (a workspace: `api` imports `common`)
const FIXTURES = new URL("../fixtures/images/", import.meta.url)
const json = readFileSync(new URL("image.json", FIXTURES), "utf8")
const binary = new Uint8Array(readFileSync(new URL("image.binpb", FIXTURES)))

const snake = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(snake)
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), snake(item)]),
  )
}

const EXPECTED_DIRECTIVES = [
  { path: ["files", "shop/v1/pet.proto", "package"], rules: ["PACKAGE_VERSION_SUFFIX"], cascade: true },
  { path: ["components", "messages", "shop.v1.pet"], rules: ["MESSAGE_PASCAL_CASE"], cascade: true },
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
]

const field = (data: number[]) => [{ no: 8042, data: new Uint8Array(data) }]

describe("loadBufImage", () => {
  it("builds a JSON image: own files are those buf did not mark as imports, locations from source info", async () => {
    const doc = await loadBufImage({ data: json, root: "/repo/api" })
    expect(doc.ownFiles).toEqual(["/repo/api/shop/v1/pet.proto"])
    expect(doc.locate(["components", "messages", "shop.v1.pet"], false)).toEqual({
      source: "/repo/api/shop/v1/pet.proto",
      range: { start: { line: 9, character: 0 }, end: { line: 14, character: 1 } },
    })
    expect(doc.locate(["components", "messages", "money.v1.Money"], false)?.source).toBe(
      "/repo/api/money/v1/money.proto",
    )
    expect(doc.directives).toEqual(EXPECTED_DIRECTIVES)
    const pet = (doc.data as { components: { messages: Record<string, { description?: string }> } }).components
      .messages["shop.v1.pet"]
    expect(pet?.description).toBe("A pet.")
    expect(doc.diagnostics).toEqual([])
    expect(doc.lint).toBeUndefined()
  })

  it("reads JSON bytes, snake_case members, and buf comment ignores only when allowed", async () => {
    const fromBytes = await loadBufImage({ data: new TextEncoder().encode(json) })
    expect(fromBytes.ownFiles).toEqual(["shop/v1/pet.proto"])
    const snaked = await loadBufImage({
      data: JSON.stringify(snake(JSON.parse(json))),
      allowCommentIgnores: false,
      imports: "all",
    })
    expect(snaked.ownFiles).toEqual(["shop/v1/pet.proto"])
    expect(snaked.directives.map((directive) => directive.rules)).toEqual([["protoapi-field-description"]])
  })

  it("reads binary images with @bufbuild/protobuf", async () => {
    const doc = await loadBufImage({ data: binary })
    expect(doc.ownFiles).toEqual(["shop/v1/pet.proto"])
    expect(doc.directives).toEqual(EXPECTED_DIRECTIVES)
    expect(doc.locate(["services", "shop.v1.PetService"], false)?.range.start).toEqual({ line: 17, character: 0 })
  })

  it("survives bytes that are not an image", async () => {
    const doc = await loadBufImage({ data: new Uint8Array([0xff, 0x01, 0x02]) })
    expect(doc.ownFiles).toEqual([])
    expect(doc.diagnostics.length).toBeGreaterThan(0)
    expect((await loadBufImage({ data: '{"file": [{"name": "a.proto", "syntax": "proto3"}, 3]}' })).ownFiles).toEqual([
      "a.proto",
    ])
    expect((await loadBufImage({ data: "{}" })).ownFiles).toEqual([])
    expect((await loadBufImage({ data: '{"file": [{"syntax": "proto3"}]}' })).ownFiles).toEqual([""])
    const { create, toBinary } = await import("@bufbuild/protobuf")
    const { FileDescriptorSetSchema } = await import("@bufbuild/protobuf/wkt")
    const set = create(FileDescriptorSetSchema, { file: [{ name: "b.proto", syntax: "proto3", package: "b" }] })
    expect((await loadBufImage({ data: toBinary(FileDescriptorSetSchema, set) })).ownFiles).toEqual(["b.proto"])
  })

  it("reads is_import from buf's image extension, skipping other fields", () => {
    expect(isImportExtension(undefined)).toBe(false)
    expect(isImportExtension([{ no: 1, data: new Uint8Array() }])).toBe(false)
    expect(isImportExtension(field([2, 0x08, 0x01]))).toBe(true)
    expect(isImportExtension(field([2, 0x08, 0x00]))).toBe(false)
    expect(isImportExtension(field([8, 0x12, 0x01, 0x41, 0x18, 0x96, 0x01, 0x08, 0x01]))).toBe(true)
    expect(isImportExtension(field([11, 0x09, 1, 2, 3, 4, 5, 6, 7, 8, 0x08, 0x01]))).toBe(true)
    expect(isImportExtension(field([7, 0x0d, 1, 2, 3, 4, 0x08, 0x01]))).toBe(true)
    expect(isImportExtension(field([3, 0x0b, 0x08, 0x01]))).toBe(false)
    expect(isImportExtension(field([0x80]))).toBe(false)
    expect(isImportExtension(field([]))).toBe(false)
    expect(isImportExtension(field([9, 0x10]))).toBe(false)
  })
})
