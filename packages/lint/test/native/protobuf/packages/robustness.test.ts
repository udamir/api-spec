import { describe, expect, it } from "vite-plus/test"
import { packageDeclared } from "../../../../src/native/protobuf/packages/declared.ts"
import { packageVersioned } from "../../../../src/native/protobuf/packages/versioned.ts"
import { packageMatchesDirectory } from "../../../../src/native/protobuf/packages/matches-directory.ts"
import { packageConsistentOptions } from "../../../../src/native/protobuf/packages/consistent-options.ts"
import { largeModule, lintModule } from "../support.ts"

describe("protobuf packages rules on a large module", () => {
  it("report nothing on a large, deeply nested valid module", async () => {
    const files = largeModule()
    for (const spec of [packageDeclared, packageVersioned, packageMatchesDirectory, packageConsistentOptions])
      expect(await lintModule(spec, files), spec.id).toEqual([])
  })
})
