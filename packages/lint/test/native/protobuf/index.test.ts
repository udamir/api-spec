import { describe, expect, it } from "vite-plus/test"
import { checkSpecs } from "../../../src/native/catalog/registry.ts"
import { RULES } from "../../../src/native/protobuf/index.ts"

describe("protobuf rules", () => {
  it("lists every rule of the protobuf style list once, for protobuf documents only", () => {
    expect(RULES.map((spec) => spec.id)).toEqual([
      "package-declared",
      "package-versioned",
      "package-matches-directory",
      "package-consistent-options",
      "message-name-pascal",
      "field-name-snake",
      "oneof-name-snake",
      "enum-name-pascal",
      "enum-value-upper-snake",
      "enum-value-prefixed",
      "enum-zero-value-unspecified",
      "service-name-pascal",
      "rpc-name-pascal",
      "rpc-messages-unique",
      "rpc-messages-named-after-rpc",
      "import-used",
      "import-not-public",
      "comment-present",
    ])
    for (const spec of RULES) expect(spec.families).toEqual(["protoapi"])
  })

  it("pass the catalog's checks", () => {
    expect(checkSpecs(RULES)).toEqual([])
  })
})
