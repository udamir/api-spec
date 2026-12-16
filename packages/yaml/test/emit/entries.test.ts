// The entries: the package root is the public API (the writer, `parse`, `parseDocument`, `patch` and YamlSyntaxError),
// `/emit` the writer alone.

import { describe, expect, it } from "vite-plus/test"
import * as emit from "../../src/emit/index.ts"
import * as root from "../../src/index.ts"
import { YamlSyntaxError } from "../../src/scanner/input/syntax-error.ts"

describe("entries", () => {
  it("the root and /emit export the same writer; the root also parse, parseDocument, patch and YamlSyntaxError", () => {
    expect(Object.keys(root).sort()).toEqual([
      "YamlSyntaxError",
      "parse",
      "parseDocument",
      "patch",
      "stringify",
      "yamlKey",
      "yamlScalar",
    ])
    expect(Object.keys(emit).sort()).toEqual(["stringify", "yamlKey", "yamlScalar"])
    expect(root.stringify).toBe(emit.stringify)
    expect(root.yamlScalar).toBe(emit.yamlScalar)
    expect(root.yamlKey).toBe(emit.yamlKey)
    expect(root.YamlSyntaxError).toBe(YamlSyntaxError)
  })
})
