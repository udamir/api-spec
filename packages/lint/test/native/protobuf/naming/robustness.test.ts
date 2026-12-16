import { describe, expect, it } from "vite-plus/test"
import { messageNamePascal } from "../../../../src/native/protobuf/naming/message-name.ts"
import { fieldNameSnake } from "../../../../src/native/protobuf/naming/field-name.ts"
import { oneofNameSnake } from "../../../../src/native/protobuf/naming/oneof-name.ts"
import { enumNamePascal } from "../../../../src/native/protobuf/naming/enum-name.ts"
import { enumValueUpperSnake } from "../../../../src/native/protobuf/naming/enum-value-name.ts"
import { serviceNamePascal } from "../../../../src/native/protobuf/naming/service-name.ts"
import { rpcNamePascal } from "../../../../src/native/protobuf/naming/rpc-name.ts"
import { largeModule, lintModule } from "../support.ts"

describe("protobuf naming rules on a large module", () => {
  it("report nothing on a large, deeply nested valid module", async () => {
    const files = largeModule()
    for (const spec of [
      messageNamePascal,
      fieldNameSnake,
      oneofNameSnake,
      enumNamePascal,
      enumValueUpperSnake,
      serviceNamePascal,
      rpcNamePascal,
    ])
      expect(await lintModule(spec, files), spec.id).toEqual([])
  })
})
