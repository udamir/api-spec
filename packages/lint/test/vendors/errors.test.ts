// The errors of tools: configuration errors keep an aspec lint error as it is, give a tool's validation errors one by
// one at the configuration file (with the pointer and place the tool gives), and name the file and tool otherwise.

import { describe, expect, it } from "vite-plus/test"
import { AspecLintError } from "../../src/core/index.ts"
import { toolConfigError } from "../../src/vendors/errors.ts"

const range = { start: { line: 2, character: 4 }, end: { line: 2, character: 9 } }

describe("toolConfigError", () => {
  it("gives every error of an aggregate at the configuration file, with the tool's path and place", () => {
    const pathed = Object.assign(new Error("must be a string"), { path: ["rules", "x"] })
    const placed = Object.assign(new Error("bad"), { path: [], source: "/p/base.yaml", range })
    const nested = new AggregateError([placed, new AggregateError([], "empty")], "")
    const error = toolConfigError("/p/x.yaml", "spectral", new AggregateError([pathed, nested], ""))
    expect(error).toBeInstanceOf(AggregateError)
    expect(error.message).toBe("Invalid spectral configuration /p/x.yaml")
    const errors = (error as AggregateError).errors as (AspecLintError & { source: string })[]
    expect(errors.map((item) => [item.code, item.message, item.source, Reflect.get(item, "range")])).toEqual([
      ["ruleset-invalid", "#/rules/x: must be a string", "/p/x.yaml", undefined],
      ["ruleset-invalid", "bad", "/p/base.yaml", range],
      ["ruleset-invalid", "empty", "/p/x.yaml", undefined],
    ])
  })

  it("names the file and the tool of any other error, and keeps an aspec lint error", () => {
    const error = toolConfigError("/p/x.yaml", "redocly", new Error("bad"))
    expect([Reflect.get(error, "code"), error.message]).toEqual(["ruleset-invalid", '"/p/x.yaml" (redocly): bad'])
    const own = new AspecLintError("vendor-missing", "install")
    expect(toolConfigError("/p/x.yaml", "buf", own)).toBe(own)
  })
})
