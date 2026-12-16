import { describe, expect, it } from "vite-plus/test"
import { commentPresent } from "../../../../src/native/protobuf/comments/present.ts"
import { largeModule, lintModule } from "../support.ts"

describe("protobuf comments rules on a large module", () => {
  it("report nothing on a large, deeply nested valid module", async () => {
    const files = largeModule()
    for (const spec of [commentPresent]) expect(await lintModule(spec, files), spec.id).toEqual([])
  })
})
