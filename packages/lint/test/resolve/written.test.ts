// The `$ref` as written (design 13 F4), unresolved references per site (F7) and key locations through the bundle.

import { range, type JsonPath, type ParsedDocument } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { memoryDocument, memoryFiles } from "./memory.ts"
import { bundle } from "../../src/resolve/bundle.ts"
import { writtenRefIn } from "../../src/resolve/written.ts"

const ROOT = "/repo/api"
const ENTRY = `${ROOT}/openapi.json`

/** A memory document whose key of a member at depth d is `d:1-2`. */
const withKeys = (document: ParsedDocument): ParsedDocument => ({
  ...document,
  locateKey: (path: JsonPath) =>
    path.length === 0 ? undefined : { source: document.source, range: range(path.length, 1, path.length, 2) },
})

const FILES = {
  [`${ROOT}/pet.json`]: { type: "object", properties: { tag: { $ref: "tag.json" }, gone: { $ref: "gone.json" } } },
  [`${ROOT}/tag.json`]: { type: "string" },
}

const entryData = () => ({
  openapi: "3.0.3",
  paths: {
    "/a": { get: { responses: { "200": { description: "", content: { "x/y": { schema: { $ref: "pet.json" } } } } } } },
    "/b": { get: { responses: { "200": { description: "", content: { "x/y": { schema: { $ref: "gone.json" } } } } } } },
  },
  components: { schemas: { Pet: { $ref: "pet.json" }, Local: { $ref: "#/components/schemas/Nothing" } } },
})

const splitBundle = () =>
  bundle(withKeys(memoryDocument(ENTRY, entryData())), {
    ...memoryFiles(FILES),
    parse: (text, uri) => withKeys(memoryDocument(uri, JSON.parse(text))),
  })

describe("Bundle.writtenRef", () => {
  it("gives the reference text before bundling, at the site where it is written", async () => {
    const unit = await splitBundle()
    expect(unit.bundled).toBe(true)
    const schema = ["paths", "/a", "get", "responses", "200", "content", "x/y", "schema"]
    expect(unit.writtenRef(schema)).toEqual({ source: ENTRY, path: schema, ref: "pet.json" })
    // an alias slot holds the content of pet.json; the `$ref` written there is the entry's
    expect(unit.writtenRef(["components", "schemas", "Pet"])).toEqual({
      source: ENTRY,
      path: ["components", "schemas", "Pet"],
      ref: "pet.json",
    })
    expect(unit.writtenRef(["components", "schemas", "Pet", "properties", "tag"])).toEqual({
      source: `${ROOT}/pet.json`,
      path: ["properties", "tag"],
      ref: "tag.json",
    })
    expect(unit.writtenRef(["components", "schemas", "Pet", "properties"])).toBeUndefined()
    expect(unit.writtenRef(["openapi"])).toBeUndefined()
  })

  it("reads the entry where the document is its own bundle", async () => {
    const unit = await bundle(memoryDocument(ENTRY, { a: { $ref: "#/b" }, b: {} }), memoryFiles({}))
    expect(unit.bundled).toBe(false)
    expect(unit.writtenRef(["a"])).toEqual({ source: ENTRY, path: ["a"], ref: "#/b" })
    expect(unit.writtenRef(["b"])).toBeUndefined()
    expect(writtenRefIn(undefined, [])).toBeUndefined()
  })
})

describe("Bundle.unresolved", () => {
  it("lists every failing site, in each file", async () => {
    const unit = await splitBundle()
    expect(unit.referenceErrors.map((error) => [error.source, error.path.join("/")])).toEqual([
      [ENTRY, "components/schemas/Local/$ref"],
      [ENTRY, "paths//b/get/responses/200/content/x/y/schema/$ref"],
      [`${ROOT}/pet.json`, "properties/gone/$ref"],
    ])
    const enoent = `Reference "gone.json" cannot be resolved: ENOENT: no such file or directory, open '${ROOT}/gone.json'`
    expect(unit.unresolved).toEqual([
      {
        source: ENTRY,
        path: ["components", "schemas", "Local"],
        ref: "#/components/schemas/Nothing",
        message: `Reference "#/components/schemas/Nothing" cannot be resolved: "${ENTRY}" has nothing at "/components/schemas/Nothing"`,
      },
      {
        source: ENTRY,
        path: ["paths", "/b", "get", "responses", "200", "content", "x/y", "schema"],
        ref: "gone.json",
        message: enoent,
      },
      { source: `${ROOT}/pet.json`, path: ["properties", "gone"], ref: "gone.json", message: enoent },
    ])
  })

  it("is empty without references", async () => {
    expect((await bundle(memoryDocument(ENTRY, { a: 1 }), memoryFiles({}))).unresolved).toEqual([])
  })
})

describe("key locations through the bundle", () => {
  it("map to the file the node is written in; an own bundle keeps the entry's", async () => {
    const unit = await splitBundle()
    expect(unit.document.locateKey?.(["components", "schemas", "Pet", "type"], true)).toEqual({
      source: `${ROOT}/pet.json`,
      range: range(1, 1, 1, 2),
    })
    const entry = withKeys(memoryDocument(ENTRY, { a: { $ref: "#/missing" } }))
    const own = await bundle(entry, memoryFiles({}))
    expect(own.document).not.toBe(entry)
    expect(own.document.locateKey?.(["a"], true)).toEqual({ source: ENTRY, range: range(1, 1, 1, 2) })
  })

  it("are absent where the documents have none", async () => {
    const unit = await bundle(memoryDocument(ENTRY, entryData()), memoryFiles(FILES))
    expect(unit.document.locateKey?.(["openapi"], true)).toBeUndefined()
    const own = await bundle(memoryDocument(ENTRY, { a: { $ref: "#/missing" } }), memoryFiles({}))
    expect("locateKey" in own.document).toBe(false)
  })
})
