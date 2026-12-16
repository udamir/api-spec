import { describe, expect, it } from "vite-plus/test"
import { enumValuePrefixed } from "../../../../src/native/protobuf/enums/value-prefixed.ts"
import { enumZeroValueUnspecified } from "../../../../src/native/protobuf/enums/zero-value-unspecified.ts"
import { largeModule, lintModule } from "../support.ts"

describe("protobuf enums rules on a large module", () => {
  it("report nothing on a large, deeply nested valid module", async () => {
    const files = largeModule()
    for (const spec of [enumValuePrefixed, enumZeroValueUnspecified])
      expect(await lintModule(spec, files), spec.id).toEqual([])
  })
})
