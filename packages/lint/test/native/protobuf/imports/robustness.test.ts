import { describe, expect, it } from "vite-plus/test"
import { importUsed } from "../../../../src/native/protobuf/imports/used.ts"
import { importNotPublic } from "../../../../src/native/protobuf/imports/not-public.ts"
import { largeModule, lintModule } from "../support.ts"

describe("protobuf imports rules on a large module", () => {
  it("report nothing on a large, deeply nested valid module", async () => {
    const files = largeModule()
    for (const spec of [importUsed, importNotPublic]) expect(await lintModule(spec, files), spec.id).toEqual([])
  })
})
