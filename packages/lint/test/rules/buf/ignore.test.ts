import { isUnder } from "../../../src/rules/functions.ts"
import { describe, expect, it } from "vite-plus/test"
import { fileOfPath, kept } from "../../../src/rules/buf/ignore.ts"

const document = {
  files: { "a/a.proto": {}, "b/b.proto": {} },
  services: { "a.S": { file: "a/a.proto" } },
  components: {
    messages: { "b.M": { file: "b/b.proto" } },
    enums: { "a.E": { file: "a/a.proto" } },
    extensions: { "b.x": { file: "b/b.proto" } },
  },
}

describe("fileOfPath", () => {
  it("finds the file of files, services and components", () => {
    expect(fileOfPath(document, ["files", "a/a.proto", "package"])).toBe("a/a.proto")
    expect(fileOfPath(document, ["services", "a.S", "methods", "M"])).toBe("a/a.proto")
    expect(fileOfPath(document, ["components", "messages", "b.M", "properties", "f"])).toBe("b/b.proto")
    expect(fileOfPath(document, ["components", "enums", "a.E"])).toBe("a/a.proto")
    expect(fileOfPath(document, ["components", "extensions", "b.x"])).toBe("b/b.proto")
  })

  it("is undefined elsewhere", () => {
    expect(fileOfPath(document, [])).toBeUndefined()
    expect(fileOfPath(document, ["files"])).toBeUndefined()
    expect(fileOfPath(document, ["components", "messages"])).toBeUndefined()
    expect(fileOfPath(document, ["components", "schemas", "x"])).toBeUndefined()
    expect(fileOfPath(document, ["info", "title"])).toBeUndefined()
    expect(fileOfPath(document, ["services", "missing"])).toBeUndefined()
  })
})

describe("isUnder", () => {
  it("matches the file, files below a directory, and `.`", () => {
    expect(isUnder("a/a.proto", ["a/a.proto"])).toBe(true)
    expect(isUnder("a/a.proto", ["a"])).toBe(true)
    expect(isUnder("ab/a.proto", ["a"])).toBe(false)
    expect(isUnder("a/a.proto", ["."])).toBe(true)
    expect(isUnder("a/a.proto", [])).toBe(false)
  })
})

describe("kept", () => {
  const results = [
    { message: "a", path: ["files", "a/a.proto"] },
    { message: "b", path: ["components", "messages", "b.M"] },
    { message: "other", path: ["info"] },
    { message: "root" },
  ]

  it("keeps every result without paths", () => {
    expect(kept(results, document, [])).toBe(results)
  })

  it("drops results in ignored files, keeps the rest", () => {
    expect(kept(results, document, ["a"])).toEqual(results.slice(1))
    expect(kept(results, document, ["b"])).toEqual([results[0], results[2], results[3]])
  })
})
