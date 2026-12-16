import { describe, expect, it } from "vite-plus/test"
import { RULES } from "../../../src/native/asyncapi/index.ts"
import { checkSpecs } from "../../../src/native/catalog/registry.ts"

describe("AsyncAPI rules", () => {
  it("lists every rule of the folder, each passing the catalog's checks", () => {
    expect(RULES.map((spec) => spec.id)).toEqual([
      "channel-address-no-query",
      "channel-address-no-trailing-slash",
      "channel-parameter-declared",
      "channel-parameter-in-address",
      "document-structure",
      "message-example-matches-payload",
      "message-id-unique",
      "operation-channel-declared",
      "operation-description",
      "operation-id-unique",
      "operation-message-in-channel",
    ])
    expect(checkSpecs(RULES)).toEqual([])
    for (const spec of RULES) expect(spec.families).toEqual(["asyncapi"])
  })
})
