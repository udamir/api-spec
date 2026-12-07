import { describe, expect, it } from "vite-plus/test"
import { memoryDocument } from "./memory.ts"
import { documentView } from "../../src/resolve/views.ts"

const data = () => ({ info: { title: "t", version: "1" }, list: [{ b: 1, a: 2 }] })

describe("documentView", () => {
  it("exposes the document as Spectral's IDocument", () => {
    const document = memoryDocument("/a.json", data())
    const view = documentView(document)
    expect(view.source).toBe("/a.json")
    expect(view.data).toBe(document.data)
    expect(view.diagnostics).toBe(document.diagnostics)
    expect("formats" in view).toBe(false)
    expect(documentView(document, { formats: null }).formats).toBeNull()
    expect(view.getRangeForJsonPath(["info", "nothing"])).toBeUndefined()
    expect(view.getRangeForJsonPath(["info", "nothing"], true)).toEqual({
      start: { line: 1, character: 0 },
      end: { line: 1, character: 2 },
    })
  })

  it("orders the keys of the document's objects as written", () => {
    const document = memoryDocument("/a.json", data())
    const view = documentView(document)
    const info = (document.data as ReturnType<typeof data>).info
    expect(Object.keys(view.trapAccess(info))).toEqual(["version", "title"])
    expect(view.trapAccess(info).title).toBe("t")
    const item = (document.data as ReturnType<typeof data>).list[0] as object
    expect(Object.keys(view.trapAccess(item))).toEqual(["a", "b"])
  })

  it("orders keys by the given path, and keeps keys the parser does not know", () => {
    const view = documentView(memoryDocument("/a.json", data()), { path: ["info"] })
    expect(Object.keys(view.trapAccess({ title: 1, extra: 2, version: 3 }))).toEqual(["version", "title", "extra"])
  })

  it("keeps the object as is without a known order", () => {
    const foreign = { z: 1, a: 2 }
    expect(documentView(memoryDocument("/a.json", data())).trapAccess(foreign)).toBe(foreign)
    const unordered = memoryDocument("/a.json", data(), { keyOrder: false })
    const info = (unordered.data as ReturnType<typeof data>).info
    expect(documentView(unordered).trapAccess(info)).toBe(info)
  })

  it("orders the keys of an object the data holds twice as at its first place", () => {
    const shared = { b: 1, a: 2 }
    const view = documentView(memoryDocument("/a.json", { x: shared, y: [shared] }))
    expect(Object.keys(view.trapAccess(shared))).toEqual(["a", "b"])
  })

  it("keeps array length and symbol keys", () => {
    const list = [{ b: 1 }]
    const view = documentView(memoryDocument("/a.json", { list }))
    expect(Reflect.ownKeys(view.trapAccess(list))).toEqual(["0", "length"])
    const tagged = { [Symbol.for("x")]: 1, a: 1 }
    expect(Reflect.ownKeys(documentView(memoryDocument("/a.json", tagged), { path: [] }).trapAccess(tagged))).toEqual([
      "a",
      Symbol.for("x"),
    ])
  })
})
