import { describe, expect, it } from "vite-plus/test"
import * as proto from "../../../src/rules/buf/index.ts"
import { lint, protoDoc } from "../proto/helpers.ts"
import { bufFunction, dirOf, quote, report, resolveOptions, validateBufOptions } from "../../../src/rules/buf/rule.ts"

describe("validateBufOptions", () => {
  it("accepts nothing, an empty object and every option", () => {
    expect(() => validateBufOptions(undefined)).not.toThrow()
    expect(() => validateBufOptions(null)).not.toThrow()
    expect(() =>
      validateBufOptions({
        enumZeroValueSuffix: "_NONE",
        serviceSuffix: "API",
        rpcAllowSameRequestResponse: true,
        rpcAllowGoogleProtobufEmptyRequests: false,
        rpcAllowGoogleProtobufEmptyResponses: true,
        commentExcludes: ["x"],
        files: ["a.proto"],
      }),
    ).not.toThrow()
  })

  it.each([
    ["x", "buf lint options must be an object"],
    [{ other: 1 }, '"other" is not a buf lint option'],
    [{ serviceSuffix: 1 }, '"serviceSuffix" must be a string'],
    [{ rpcAllowSameRequestResponse: "yes" }, '"rpcAllowSameRequestResponse" must be a boolean'],
    [{ files: [1] }, '"files" must be an array of strings'],
    [{ commentExcludes: "x" }, '"commentExcludes" must be an array of strings'],
  ])("rejects %j", (options, message) => {
    expect(() => validateBufOptions(options)).toThrow(message)
  })

  it("is the validator of every function", () => {
    expect(bufFunction("bufTest", () => undefined).validator).toBe(validateBufOptions)
  })

  it("names every exported rule function by its export name (the IR's `functionName`)", () => {
    const functions = Object.entries(proto).filter(([key]) => key.startsWith("buf") && key !== "bufLintRules")
    expect(functions.length).toBeGreaterThan(40)
    for (const [key, value] of functions) expect([key, (value as { name?: unknown }).name]).toEqual([key, key])
  })
})

describe("resolveOptions", () => {
  it("applies buf's defaults (an empty suffix is the default)", () => {
    expect(resolveOptions(undefined)).toEqual({
      enumZeroValueSuffix: "_UNSPECIFIED",
      serviceSuffix: "Service",
      rpcAllowSameRequestResponse: false,
      rpcAllowGoogleProtobufEmptyRequests: false,
      rpcAllowGoogleProtobufEmptyResponses: false,
      commentExcludes: ["buf:lint:ignore"],
    })
    expect(resolveOptions({ enumZeroValueSuffix: "", serviceSuffix: "API", commentExcludes: [] })).toMatchObject({
      enumZeroValueSuffix: "_UNSPECIFIED",
      serviceSuffix: "API",
      commentExcludes: [],
    })
  })
})

describe("bufFunction", () => {
  const doc = protoDoc({ files: { "a.proto": {}, "b.proto": { bundled: true }, "c.proto": {} } })
  const files = bufFunction("bufFiles", (scope) => {
    for (const name of scope.own) report(scope, ["files", name], name)
  })

  it("lints the files not marked bundled, or the files given", () => {
    expect(lint(files, doc).map((r) => r.message)).toEqual(["a.proto", "c.proto"])
    expect(lint(files, doc, { files: ["c.proto"] }).map((r) => r.message)).toEqual(["c.proto"])
  })

  it("prefixes result paths with the path of the input", () => {
    expect(lint(files, doc, { files: ["a.proto"] }, { path: ["root"] })).toEqual([
      { message: "a.proto", path: ["root", "files", "a.proto"] },
    ])
  })
})

describe("quote", () => {
  it("quotes as Go's %q", () => {
    expect(quote('a"b\\c')).toBe('"a\\"b\\\\c"')
    expect(quote("\n\r\t\u0007\b\f\v")).toBe('"\\n\\r\\t\\a\\b\\f\\v"')
    expect(quote("\u0000\u007f")).toBe('"\\x00\\x7f"')
    expect(quote("  é 😀")).toBe('"\\u00a0\\u2028é 😀"')
    expect(quote("\u{e0001}")).toBe('"\\U000e0001"')
    // the printable-ASCII fast path quotes every ASCII rune as the rune-by-rune escape does ("é" takes that path)
    for (let code = 0; code < 0x80; code++) {
      const rune = String.fromCodePoint(code)
      expect(quote(`a${rune}`)).toBe(quote(`a${rune}é`).replace("é", ""))
    }
  })
})

describe("dirOf", () => {
  it("is Go's path.Dir", () => {
    expect(dirOf("a.proto")).toBe(".")
    expect(dirOf("a/b/c.proto")).toBe("a/b")
    expect(dirOf("/a.proto")).toBe("/")
  })
})
