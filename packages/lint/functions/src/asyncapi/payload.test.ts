// asyncApiPayloadValidation over schemas that need the Ajv fallback or do not compile (first in its process, so
// the fallback is not loaded yet).

import { describe, expect, it } from "vite-plus/test"
import { spectralContext, toContext } from "../../test/oracle.ts"
import { createAsyncApiPayloadValidation } from "./schema-functions.ts"

const id = "http://asyncapi.com/definitions/2.6.0/schema.json"
const context = toContext(spectralContext({ formats: ["aas2", "aas2_6"], path: ["payload"] }))

describe("asyncApiPayloadValidation", () => {
  it("waits for the Ajv fallback when the schema needs it", async () => {
    const fn = createAsyncApiPayloadValidation({
      "2.6.0": { definitions: { [id]: { $id: id, type: "string", errorMessage: "text please, not ${0}" } } },
    })
    const results = fn(1, null, context)
    expect(results).toBeInstanceOf(Promise)
    expect(await results).toEqual([{ message: "text please, not 1", path: ["payload"] }])
  })

  it("reports a schema that does not compile", () => {
    const fn = createAsyncApiPayloadValidation({ "2.6.0": { definitions: { [id]: { $id: id, $ref: "#/missing" } } } })
    expect(fn(1, null, context)).toEqual([
      { message: expect.stringContaining("can't resolve reference"), path: ["payload"] },
    ])
  })
})
