// oasExample in place on a schema whose evaluated properties Ajv merges at run time (replayed natively).

import { describe, expect, it } from "vite-plus/test"
import { compare, spectralContext, toContext } from "../../oracle.ts"
import { oasExample } from "../../../../src/rules/spectral/oas/example.ts"

describe("oasExample with run-time evaluated properties", () => {
  it("validates in place without Ajv", async () => {
    const schema = {
      unevaluatedProperties: false,
      anyOf: [{ properties: { a: {} } }, { properties: { b: {} } }],
      example: { a: 1, c: 2 },
    }
    const data = { openapi: "3.1.0", components: { schemas: { A: schema } } }
    const spec = { data, path: ["components", "schemas", "A"], formats: ["oas3", "oas3_1"] }
    const options = { schemaField: "$", oasVersion: 3, type: "schema" }
    expect(oasExample(schema, options, toContext(spectralContext(spec)))).toHaveLength(1)
    const { expected, actual } = await compare("oasExample", schema, options, spec)
    expect(actual).toBe(expected)
  })
})
