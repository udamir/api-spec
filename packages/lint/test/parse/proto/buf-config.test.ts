import { describe, expect, it } from "vite-plus/test"
import { readBufWorkYaml, readBufYaml } from "../../../src/parse/proto/buf-config.ts"

describe("buf.yaml", () => {
  it("reads a v1 module: one module at its directory with its excludes; the lint section is not read", () => {
    const text = ["version: v1", "build:", "  excludes: [vendor]", "lint:", "  use: [STANDARD]"].join("\n")
    expect(readBufYaml(text, "/m/buf.yaml")).toEqual([{ path: ".", roots: ["."], excludes: ["vendor"] }])
  })

  it("reads v1beta1 roots; no version means v1; a file that is not a mapping is one default module", () => {
    expect(readBufYaml("version: v1beta1\nbuild:\n  roots: [proto, vendor]\n", "/m/buf.yaml")).toEqual([
      { path: ".", roots: ["proto", "vendor"], excludes: [] },
    ])
    expect(readBufYaml("version: v1beta1\n", "/m/buf.yaml")[0]?.roots).toEqual(["."])
    expect(readBufYaml("build:\n  roots: [x]\n", "/m/buf.yaml")).toEqual([{ path: ".", roots: ["."], excludes: [] }])
    expect(readBufYaml("- not a map", "/m/buf.yaml")).toEqual([{ path: ".", roots: ["."], excludes: [] }])
  })

  it("reads v2 modules with excludes made relative to each module", () => {
    const text = [
      "version: v2",
      "modules:",
      "  - path: proto/a",
      "    excludes: [proto/a/vendor, proto/a, other/y]",
      "  - path: proto/b",
      "  - not a module",
      "lint:",
      "  use: [BASIC]",
    ].join("\n")
    expect(readBufYaml(text, "/w/buf.yaml")).toEqual([
      { path: "proto/a", roots: ["."], excludes: ["vendor", ".", "other/y"] },
      { path: "proto/b", roots: ["."], excludes: [] },
    ])
    expect(readBufYaml("version: v2\n", "/w/buf.yaml")).toEqual([{ path: ".", roots: ["."], excludes: [] }])
    expect(readBufYaml("version: v2\nmodules:\n  - excludes: [v]\n", "/w/buf.yaml")).toEqual([
      { path: ".", roots: ["."], excludes: ["v"] },
    ])
  })

  it("reads buf.work.yaml directories", () => {
    expect(readBufWorkYaml("version: v1\ndirectories: [proto, vendor/proto]\n", "/w/buf.work.yaml")).toEqual([
      "proto",
      "vendor/proto",
    ])
    expect(readBufWorkYaml("version: v1\n", "/w/buf.work.yaml")).toEqual([])
  })
})
