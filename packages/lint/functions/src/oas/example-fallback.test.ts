// oasExample in place on a schema that needs the Ajv fallback (first in its process, so it is not loaded yet).

import { describe, expect, it } from "vite-plus/test"
import { compare, spectralContext, toContext } from "../../test/oracle.ts"
import { oasExample } from "./example.ts"

describe("oasExample with the Ajv fallback", () => {
  it("returns a promise for a schema the interpreter declines", async () => {
    const schema = {
      unevaluatedProperties: false,
      anyOf: [{ properties: { a: {} } }, { properties: { b: {} } }],
      example: { a: 1, c: 2 },
    }
    const data = { openapi: "3.1.0", components: { schemas: { A: schema } } }
    const spec = { data, path: ["components", "schemas", "A"], formats: ["oas3", "oas3_1"] }
    const options = { schemaField: "$", oasVersion: 3, type: "schema" }
    const results = oasExample(schema, options, toContext(spectralContext(spec)))
    expect(results).toBeInstanceOf(Promise)
    expect(await results).toHaveLength(1)
    const { expected, actual } = await compare("oasExample", schema, options, spec)
    expect(actual).toBe(expected)
  })
})
