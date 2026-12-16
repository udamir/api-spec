import { describe, expect, it } from "vite-plus/test"
import { arrayLimited } from "../../../../src/native/security/schemas/array-limited.ts"
import { integerFormat } from "../../../../src/native/security/schemas/integer-format.ts"
import { integerLimited } from "../../../../src/native/security/schemas/integer-limited.ts"
import { objectClosed } from "../../../../src/native/security/schemas/object-closed.ts"
import { stringConstrained } from "../../../../src/native/security/schemas/string-constrained.ts"
import { stringLimited } from "../../../../src/native/security/schemas/string-limited.ts"
import { lintWith } from "../../support/lint-with.ts"
import { deepSchema } from "../documents.ts"
import { inBody } from "./cases.ts"

describe("security schemas on a deeply nested document", () => {
  it("report nothing on a deep, fully constrained request schema", async () => {
    const leaf = { type: "array", maxItems: 5, items: { type: "integer", format: "int32", minimum: 0, maximum: 9 } }
    const text = inBody("3.1.0", deepSchema(400, leaf))
    for (const spec of [stringLimited, stringConstrained, arrayLimited, integerLimited, integerFormat, objectClosed])
      expect(await lintWith(spec, text)).toEqual([])
  })
})
