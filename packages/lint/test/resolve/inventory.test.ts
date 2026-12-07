import { describe, expect, it } from "vite-plus/test"
import { memoryDocument, memoryFiles } from "./memory.ts"
import { bundle } from "../../src/resolve/bundle.ts"
import { createInventory } from "../../src/resolve/inventory.ts"
import type { Inventory } from "../../src/resolve/types.ts"

const ROOT = "/repo"
const ENTRY = `${ROOT}/openapi.json`

const single = () => ({
  a: { $ref: "#/defs/A" },
  defs: {
    A: { type: "object", properties: { self: { $ref: "#/defs/A" }, b: { $ref: "#/defs/B" } } },
    B: { type: "string" },
  },
  failed: { $ref: "missing.json", known: { x: 1 }, hidden: { $ref: "#/defs/B" } },
  throughFailed: { $ref: "#/failed/known" },
  throughFailedMissing: { $ref: "#/failed/unknown" },
  externalNoSlash: { $ref: "other.json#foo" },
  toFailed: { $ref: "#/failed" },
  missingLocal: { $ref: "#/defs/Nope" },
  badEscape: { $ref: "#/defs/a%ZZ" },
  noSlash: { $ref: "#foo" },
  externalMissing: { $ref: "other.json#/nope/deeper" },
  externalFailed: { $ref: "gone.json#/x" },
  withSibling: { $ref: "#/defs/B", description: "d" },
  list: [{ $ref: "#/defs/B" }],
  chain: { $ref: "#/a" },
  plain: { value: 1 },
})

const open = async (data: unknown, files: Record<string, unknown> = { [`${ROOT}/other.json`]: { nope: 1 } }) =>
  createInventory(await bundle(memoryDocument(ENTRY, data), memoryFiles(files)))

const mapped = (inventory: Inventory, path: (string | number)[], resolved = true) => {
  const origin = inventory.origin(path, resolved)
  return origin === null ? null : [origin.document.source, origin.path.join("/"), origin.missing.join("/")]
}

describe("createInventory: resolved tree", () => {
  it("is the data itself without references", async () => {
    const data = { a: 1 }
    const inventory = await open(data)
    expect(inventory.isResolved).toBe(true)
    expect(inventory.resolved).toBe(data)
    expect(inventory.unresolved).toBe(data)
    expect(mapped(inventory, ["a", "b"])).toEqual([ENTRY, "a", "b"])
  })

  it("is built on first access, with cycles cut as json-ref-resolver does", async () => {
    const inventory = await open(single())
    expect(inventory.isResolved).toBe(false)
    const resolved = inventory.resolved as ReturnType<typeof single> & Record<string, unknown>
    expect(inventory.isResolved).toBe(true)
    expect(inventory.resolved).toBe(resolved)
    expect(resolved.a).toEqual({
      type: "object",
      properties: { self: { $ref: "#/defs/A" }, b: { type: "string" } },
    })
    expect(resolved.withSibling).toEqual({ type: "string" })
    expect(resolved.throughFailed).toEqual({ x: 1 })
    expect(resolved.failed).toBe((inventory.unresolved as typeof resolved).failed)
  })

  it("leaves out what the bundle hoisted", async () => {
    const files = {
      [`${ROOT}/pet.json`]: { type: "object", properties: { owner: { $ref: "owner.json" } } },
      [`${ROOT}/owner.json`]: { type: "string" },
    }
    const entry = { openapi: "3.0.3", paths: { "/p": { get: { responses: { "200": { $ref: "resp.json" } } } } } }
    const inventory = createInventory(
      await bundle(
        memoryDocument(ENTRY, entry),
        memoryFiles({ ...files, [`${ROOT}/resp.json`]: { description: "x" } }),
      ),
    )
    expect(inventory.bundle.document.data).toHaveProperty("components.responses.resp")
    expect(inventory.resolved).toEqual({
      openapi: "3.0.3",
      paths: { "/p": { get: { responses: { "200": { description: "x" } } } } },
    })
  })

  it("keeps the bundle intact when it removes hoisted definitions", async () => {
    const files = {
      [`${ROOT}/a.json`]: { type: "string" },
      [`${ROOT}/b.json`]: { type: "number" },
    }
    const entry = {
      openapi: "3.0.3",
      paths: {},
      components: {
        schemas: { Own: { type: "object", properties: { a: { $ref: "a.json" }, b: { $ref: "b.json" } } } },
      },
    }
    const inventory = createInventory(await bundle(memoryDocument(ENTRY, entry), memoryFiles(files)))
    const schemas = Object.keys((inventory.bundle.document.data as typeof entry).components.schemas)
    expect(schemas).toEqual(["Own", "a", "b"])
    expect(inventory.resolved).toEqual({
      openapi: "3.0.3",
      paths: {},
      components: {
        schemas: { Own: { type: "object", properties: { a: { type: "string" }, b: { type: "number" } } } },
      },
    })
    expect(Object.keys((inventory.bundle.document.data as typeof entry).components.schemas)).toEqual(schemas)
  })

  it("needs no removal when the bundle only inlined", async () => {
    const entry = { openapi: "3.0.3", paths: { "/p": { $ref: "p.json" } } }
    const inventory = createInventory(
      await bundle(memoryDocument(ENTRY, entry), memoryFiles({ [`${ROOT}/p.json`]: { summary: "s" } })),
    )
    expect(inventory.resolved).toEqual({ openapi: "3.0.3", paths: { "/p": { summary: "s" } } })
  })

  it("is the data when the bundle data is not an object", async () => {
    const inventory = createInventory(await bundle(memoryDocument(ENTRY, "text", { hasRefs: false }), memoryFiles({})))
    expect(inventory.view().graph).toBeNull()
  })
})

describe("createInventory: reference sites", () => {
  it("lists the `$ref` objects of a bundle of one file where the reference graph found them", async () => {
    expect((await open({ a: 1 })).referenceSites()).toEqual([])
    const inventory = await open({ a: { $ref: "#/b" }, b: { c: [{ $ref: "#/a" }] } })
    expect(inventory.dereferences).toBe(true)
    expect(inventory.referenceSites()).toEqual([
      { location: ["a"], ref: "#/b" },
      { location: ["b", "c", "0"], ref: "#/a" },
    ])
  })

  it("has none for a bundle with content of other files", async () => {
    const inventory = await open({ a: { $ref: "other.json" } }, { [`${ROOT}/other.json`]: { k: 1 } })
    expect(inventory.referenceSites()).toBeUndefined()
  })
})

describe("createInventory: origin mapping (Spectral's findAssociatedItemForPath)", () => {
  it("maps paths without references to the entry, with the missing tail", async () => {
    const inventory = await open(single())
    expect(mapped(inventory, ["plain", "value"])).toEqual([ENTRY, "plain/value", ""])
    expect(mapped(inventory, ["plain", "nothing", "deeper"])).toEqual([ENTRY, "plain", "nothing/deeper"])
    expect(mapped(inventory, ["plain", "nothing"], false)).toEqual([ENTRY, "plain", "nothing"])
  })

  it("maps resolved content to where it is written", async () => {
    const inventory = await open(single())
    expect(mapped(inventory, ["a", "type"])).toEqual([ENTRY, "defs/A/type", ""])
    expect(mapped(inventory, ["a"])).toEqual([ENTRY, "defs/A", ""])
    expect(mapped(inventory, ["chain", "type"])).toEqual([ENTRY, "defs/A/type", ""])
    expect(mapped(inventory, ["list", 0, "type"])).toEqual([ENTRY, "defs/B/type", ""])
    expect(mapped(inventory, ["withSibling", "type"])).toEqual([ENTRY, "defs/B/type", ""])
    expect(mapped(inventory, ["a", "properties", "b", "missing"])).toEqual([ENTRY, "defs/B", "missing"])
  })

  it("does not follow references kept on a cycle", async () => {
    const inventory = await open(single())
    expect(mapped(inventory, ["a", "properties", "self", "$ref"])).toEqual([ENTRY, "defs/A/properties/self/$ref", ""])
    expect(mapped(inventory, ["a", "properties", "self", "type"])).toEqual([ENTRY, "defs/A/properties/self", "type"])
  })

  it("follows failed references the way json-ref-resolver's refMap records them", async () => {
    const inventory = await open(single())
    // a pointer through raw members of a reference whose document failed to load
    expect(mapped(inventory, ["throughFailed", "x"])).toEqual([ENTRY, "failed/known/x", ""])
    // a document that was not loaded: the closest node of the requested path, in the document being walked
    expect(mapped(inventory, ["toFailed", "known"])).toEqual([ENTRY, "toFailed", "known"])
    expect(mapped(inventory, ["externalFailed", "x"])).toEqual([ENTRY, "externalFailed", "x"])
    // a missing pointer: its deepest existing node
    expect(mapped(inventory, ["missingLocal"])).toEqual([ENTRY, "defs", ""])
    expect(mapped(inventory, ["badEscape"])).toEqual([ENTRY, "defs", ""])
    expect(mapped(inventory, ["externalMissing"])).toEqual([`${ROOT}/other.json`, "nope", ""])
    expect(mapped(inventory, ["externalNoSlash"])).toEqual([`${ROOT}/other.json`, "", ""])
    // the `$ref` member itself is written in the entry
    expect(mapped(inventory, ["missingLocal", "$ref"])).toEqual([ENTRY, "missingLocal/$ref", ""])
    // a pointer without a leading `/` never reaches the refMap
    expect(mapped(inventory, ["noSlash"])).toEqual([ENTRY, "noSlash", ""])
    // the walk ends at the failed reference, before the references among its members
    expect(mapped(inventory, ["failed", "hidden", "type"])).toEqual([ENTRY, "failed/hidden", "type"])
  })

  it("gives up without a source, as Spectral does", async () => {
    const inventory = createInventory(
      await bundle(memoryDocument(null, { a: { $ref: "#/b" }, b: { c: 1 } }), memoryFiles({})),
    )
    expect(inventory.origin(["a", "c"], true)).toBeNull()
    expect(inventory.view().findAssociatedItemForPath(["a", "c"], true)).toBeNull()
    expect(inventory.origin(["b", "c"], true)?.path).toEqual(["b", "c"])
  })

  it("stops after a bounded number of hops on a pure reference loop", async () => {
    const inventory = await open({ x: { $ref: "#/y" }, y: { $ref: "#/x" } })
    expect(inventory.bundle.referenceErrors).toEqual([])
    expect(mapped(inventory, ["x"])).toEqual([ENTRY, "x", ""])
  })

  it("maps through the files of a bundle", async () => {
    const files = {
      [`${ROOT}/pet.json`]: {
        type: "object",
        properties: { tag: { $ref: "#/definitions/Tag" } },
        definitions: { Tag: { type: "string" } },
      },
    }
    const entry = {
      openapi: "3.0.3",
      paths: { "/p": { get: { responses: { "200": { content: { "a/b": { schema: { $ref: "pet.json" } } } } } } } },
    }
    const inventory = createInventory(await bundle(memoryDocument(ENTRY, entry), memoryFiles(files)))
    const schema = ["paths", "/p", "get", "responses", "200", "content", "a/b", "schema"]
    expect(mapped(inventory, [...schema, "properties", "tag", "type"])).toEqual([
      `${ROOT}/pet.json`,
      "definitions/Tag/type",
      "",
    ])
    expect(mapped(inventory, ["components", "schemas", "pet", "type"], false)).toEqual([`${ROOT}/pet.json`, "type", ""])
    expect(mapped(inventory, ["components", "schemas"], false)).toEqual([ENTRY, "", "components/schemas"])
  })
})

describe("createInventory: reference errors", () => {
  it("reports each distinct message once, with json-ref-resolver's wording", async () => {
    const inventory = await open(single())
    expect(inventory.bundle.referenceErrors.map((error) => [error.message, error.path.join("/")])).toEqual([
      [`ENOENT: no such file or directory, open '${ROOT}/missing.json'`, "failed/$ref"],
      [`'#foo' JSON pointer is invalid`, "externalNoSlash/$ref"],
      [`'#/nope/deeper' does not exist @ '${ROOT}/other.json'`, "externalMissing/$ref"],
      [`ENOENT: no such file or directory, open '${ROOT}/gone.json'`, "externalFailed/$ref"],
      ["'#/failed/unknown' does not exist", "throughFailedMissing/$ref"],
      ["'#/defs/Nope' does not exist", "missingLocal/$ref"],
      ["'#/defs/a%ZZ' does not exist", "badEscape/$ref"],
    ])
  })

  it("falls back to an empty range where the document cannot locate the site", async () => {
    const entry = { ...memoryDocument(ENTRY, { a: { $ref: "#/b" } }), locate: () => undefined }
    const unit = await bundle(entry, memoryFiles({}))
    expect(unit.referenceErrors[0]?.range).toEqual({ start: { line: 0, character: 0 }, end: { line: 0, character: 0 } })
  })

  it("maps without a graph when the parser found no reference", async () => {
    const unit = await bundle(
      memoryDocument(ENTRY, { a: { $ref: "#/b" }, b: { c: 1 } }, { hasRefs: false }),
      memoryFiles({}),
    )
    const view = createInventory(unit).view()
    expect(view.findAssociatedItemForPath(["a", "c"], true)?.path).toEqual(["a"])
    expect(view.graph?.overallOrder()).toEqual([ENTRY])
  })
})

describe("createInventory: Spectral facades", () => {
  it("gives the document, trees and formats", async () => {
    const inventory = await open(single())
    const formats = new Set([Object.assign(() => true, { displayName: "OpenAPI 3.0" })])
    const view = inventory.view(formats)
    expect(view.document.source).toBe(ENTRY)
    expect(view.document.data).toBe(inventory.unresolved)
    expect(view.document.formats).toBe(formats)
    expect(view.formats).toBe(formats)
    expect(view.unresolved).toBe(inventory.unresolved)
    expect(view.resolved).toBe(inventory.resolved)
    expect("formats" in inventory.view()).toBe(false)
  })

  it("associates resolved paths with the document they are written in", async () => {
    const inventory = await open(single())
    const formats = new Set([Object.assign(() => true, { displayName: "OpenAPI 3.0" })])
    const item = inventory.view(formats).findAssociatedItemForPath(["a", "properties", "b", "x"], true)
    expect(item?.path).toEqual(["defs", "B"])
    expect(item?.missingPropertyPath).toEqual(["defs", "B", "x"])
    expect(item?.document.source).toBe(ENTRY)
    expect(item?.document.formats).toBe(formats)
    const other = inventory.view(formats).findAssociatedItemForPath(["externalMissing"], true)
    expect(other?.document.source).toBe(`${ROOT}/other.json`)
    expect(other?.document.formats).toBeUndefined()
  })

  it("lists the referenced documents by source", async () => {
    const inventory = await open(single())
    const view = inventory.view()
    expect(Object.keys(view.referencedDocuments)).toEqual([`${ROOT}/other.json`])
    expect(view.referencedDocuments).toBe(view.referencedDocuments)
  })

  it("lists json-ref-resolver's graph nodes", async () => {
    const inventory = await open(single())
    const order = inventory.view().graph?.overallOrder() ?? []
    expect(order).toContain(ENTRY)
    expect(order).toContain(`${ENTRY}#/defs/B`)
    expect(order).toContain(`${ROOT}/other.json#/nope/deeper`)
    expect(order).toContain(`${ROOT}/missing.json`)
    expect(order).toContain(`${ROOT}/other.json`)
    // a reference to an ancestor, an unparsable pointer and references inside a `$ref` node are not in the graph
    expect(order.filter((node) => node.endsWith("#/defs/A"))).toEqual([`${ENTRY}#/defs/A`])
    expect(order).not.toContain(`${ENTRY}#foo`)
    expect(order).toContain(`${ENTRY}#/failed/known`)
    const graph = inventory.view().graph
    expect(graph?.overallOrder()).toEqual(graph?.overallOrder())
  })

  it("leaves out a reference to its own ancestor", async () => {
    const inventory = await open({ defs: { A: { properties: { self: { $ref: "#/defs/A" } } } } })
    expect(inventory.view().graph?.overallOrder()).toEqual([ENTRY])
  })

  it("counts hoisted definitions as referenced", async () => {
    const entry = { openapi: "3.0.3", paths: { "/p": { get: { responses: { "200": { $ref: "r.json" } } } } } }
    const inventory = createInventory(
      await bundle(memoryDocument(ENTRY, entry), memoryFiles({ [`${ROOT}/r.json`]: { description: "x" } })),
    )
    expect(inventory.view().graph?.overallOrder()).toEqual([
      ENTRY,
      `${ROOT}/r.json`,
      `${ENTRY}#/components/responses/r`,
    ])
  })

  it("names a source-less entry `root` and its targets by their pointers, as json-ref-resolver does", async () => {
    const inventory = createInventory(await bundle(memoryDocument(null, { a: { $ref: "#/b" }, b: 1 }), memoryFiles({})))
    expect(inventory.view().graph?.overallOrder()).toEqual(["root", "#/b"])
    expect(inventory.view().graph?.nodes).toEqual({ root: { refMap: { "#/a": "#/b" } }, "#/b": { refMap: {} } })
  })

  it("lists in the refMap only the external references that were followed", async () => {
    const data = { a: { $ref: "x.json" }, b: { $ref: "#/c" }, c: 1 }
    const inventory = createInventory(await bundle(memoryDocument(ENTRY, data, { hasRefs: false }), memoryFiles({})))
    expect(inventory.entryDereference.refMap).toEqual({ "#/b": "#/c" })
    expect(inventory.view().referencedDocuments).toEqual({})
  })
})
