// asyncApiPayloadValidation over schemas with ajv-errors templates or that do not compile.

import { describe, expect, it } from "vite-plus/test"
import { spectralContext, toContext } from "../../oracle.ts"
import { createAsyncApiPayloadValidation } from "../../../../src/rules/spectral/asyncapi/schema-functions.ts"

const id = "http://asyncapi.com/definitions/2.6.0/schema.json"
const context = toContext(spectralContext({ formats: ["aas2", "aas2_6"], path: ["payload"] }))

describe("asyncApiPayloadValidation", () => {
  it("interprets ajv-errors' message templates natively", () => {
    const fn = createAsyncApiPayloadValidation({
      "2.6.0": { definitions: { [id]: { $id: id, type: "string", errorMessage: "text please, not ${0}" } } },
    })
    expect(fn(1, null, context)).toEqual([{ message: "text please, not 1", path: ["payload"] }])
  })

  it("reports a schema that does not compile", () => {
    const fn = createAsyncApiPayloadValidation({ "2.6.0": { definitions: { [id]: { $id: id, $ref: "#/missing" } } } })
    expect(fn(1, null, context)).toEqual([
      { message: expect.stringContaining("can't resolve reference"), path: ["payload"] },
    ])
  })
})
