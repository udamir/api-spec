import type { FunctionContext, FunctionOutput, RuleFunction } from "@aspec/lint-core"
import { describe, expect, it } from "vite-plus/test"
import { fileOfPath, ignoring, isUnder } from "./ignore.ts"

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

const fn = (output: () => FunctionOutput | Promise<FunctionOutput>): RuleFunction => {
  const rule: RuleFunction = () => output()
  Object.defineProperty(rule, "name", { value: "bufRule" })
  return rule
}

const validator = (): void => {}

describe("ignoring", () => {
  const context = { path: [] } as unknown as FunctionContext
  const results = [
    { message: "a", path: ["files", "a/a.proto"] },
    { message: "b", path: ["components", "messages", "b.M"] },
    { message: "other", path: ["info"] },
    { message: "root" },
  ]

  it("returns the function itself without paths", () => {
    const rule = fn(() => results)
    expect(ignoring(rule, [])).toBe(rule)
  })

  it("drops results in ignored files, keeps the rest", () => {
    const rule = Object.assign(
      fn(() => results),
      { validator },
    )
    const filtered = ignoring(rule, ["a"])
    expect(filtered.name).toBe("bufRule")
    expect(filtered.validator).toBe(validator)
    expect(filtered(document, null, context)).toEqual(results.slice(1))
  })

  it("filters asynchronous results and passes no results through", async () => {
    const asynchronous = ignoring(
      fn(async () => results),
      ["b"],
    )
    expect(asynchronous.validator).toBeUndefined()
    expect(await asynchronous(document, null, context)).toEqual([results[0], results[2], results[3]])
    expect(
      ignoring(
        fn(() => undefined),
        ["b"],
      )(document, null, context),
    ).toBeUndefined()
  })
})
