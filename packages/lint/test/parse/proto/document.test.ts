import type { BuildResult } from "protoapi"
import { describe, expect, it } from "vite-plus/test"
import { protoDocument } from "../../../src/parse/proto/document.ts"

const at = (file: string, line: number) => ({ file, start: { line, column: 0 }, end: { line, column: 4 } })

const build = (document: BuildResult["document"], issues: BuildResult["issues"] = []): BuildResult => ({
  document,
  sourceMap: { "#/components/messages/a.M": at("a.proto", 3) },
  issues,
})

describe("protoDocument", () => {
  it("locates issues by location, by pointer, by file or not at all", () => {
    const result = build({ protoapi: "0.1" }, [
      { code: "unsupported", message: "by pointer", pointer: "#/components/messages/a.M/properties/x" },
      { code: "no-source-info", message: "by file", file: "a.proto" },
      { code: "annotation-conflict", message: "nowhere" },
      { code: "duplicate-name", message: "pointer without entry", pointer: "#/nothing" },
    ])
    const doc = protoDocument({
      result,
      sourceMap: result.sourceMap,
      files: new Map([["a.proto", "/r/a.proto"]]),
      own: new Set(["a.proto"]),
      lint: undefined,
      directives: [],
    })
    expect(doc.diagnostics.map((d) => [d.message, d.severity, d.source, d.range.start.line, d.path])).toEqual([
      ["by pointer", 1, "/r/a.proto", 3, ["components", "messages", "a.M", "properties", "x"]],
      ["by file", 1, "/r/a.proto", 0, []],
      ["nowhere", 1, undefined, 0, []],
      ["pointer without entry", 0, undefined, 0, ["nothing"]],
    ])
    expect(doc.index.hasRefs).toBe(false)
    expect(doc.source).toBe("/r/a.proto")
  })

  it("knows whether a document has references", () => {
    const options = { files: new Map(), own: new Set<string>(), lint: undefined, directives: [] }
    const withRef = build({
      protoapi: "0.1",
      components: {
        messages: { "a.M": { type: "object", properties: { x: { number: 1, $ref: "#/components/messages/a.M" } } } },
      },
    })
    expect(protoDocument({ ...options, result: withRef, sourceMap: withRef.sourceMap }).index.hasRefs).toBe(true)
    const service = build({
      protoapi: "0.1",
      services: { "a.S": { methods: {} } },
    })
    expect(protoDocument({ ...options, result: service, sourceMap: service.sourceMap }).index.hasRefs).toBe(true)
    const plain = build({
      protoapi: "0.1",
      components: {
        messages: { "a.M": { type: "object", properties: { x: { number: 1, type: "string" } } }, "a.N": {} as never },
      },
    })
    const doc = protoDocument({ ...options, result: plain, sourceMap: plain.sourceMap })
    expect(doc.index.hasRefs).toBe(false)
    expect(doc.source).toBeNull()
  })
})
