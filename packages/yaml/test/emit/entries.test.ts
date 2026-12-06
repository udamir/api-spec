// The entries: the package root is the public API (the writer, `parse`, `parseDocument`, `patch` and YamlSyntaxError), `/emit` the writer alone, and the
// Spectral reader of 1.0.0-rc.1 the internal `/spectral` entry, unchanged.

import { describe, expect, it } from "vite-plus/test"
import * as emit from "../../src/emit/index.ts"
import * as root from "../../src/index.ts"
import { YamlSyntaxError } from "../../src/scanner/error.ts"
import * as spectral from "../../src/spectral.ts"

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

  it("/spectral is the reader of 1.0.0-rc.1", () => {
    expect(Object.keys(spectral).sort()).toEqual(["AliasCycleError", "KIND", "load", "parse"])
    expect(spectral.parse("a: [1, 2]\n").data).toEqual({ a: [1, 2] })
  })
})
