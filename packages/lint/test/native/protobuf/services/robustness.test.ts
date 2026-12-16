import { describe, expect, it } from "vite-plus/test"
import { rpcMessagesUnique } from "../../../../src/native/protobuf/services/messages-unique.ts"
import { rpcMessagesNamedAfterRpc } from "../../../../src/native/protobuf/services/messages-named.ts"
import { largeModule, lintModule } from "../support.ts"

describe("protobuf services rules on a large module", () => {
  it("report nothing on a large, deeply nested valid module", async () => {
    const files = largeModule()
    for (const spec of [rpcMessagesUnique, rpcMessagesNamedAfterRpc])
      expect(await lintModule(spec, files), spec.id).toEqual([])
  })
})
