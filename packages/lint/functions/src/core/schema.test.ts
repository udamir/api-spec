// The `schema` function against @stoplight/spectral-functions' (Ajv): results, compile errors, missing references,
// the Ajv fallback for ajv-errors' errorMessage templates, prepareResults and option errors.

import { describe, expect, it } from "vite-plus/test"
import { compare, toContext, spectralContext } from "../../test/oracle.ts"
import { schema } from "./schema.ts"

const same = async (input: unknown, options: unknown, rule = { resolved: true }): Promise<string> => {
  const { expected, actual } = await compare("schema", input, options, { path: ["a", 0], rule })
  expect(actual).toBe(expected)
  return actual
}

const withPrepare = (prepare: unknown): unknown => ({ schema: { type: "string" }, prepareResults: prepare })

describe("schema", () => {
  it("falls back to Ajv for errorMessage templates with allErrors, returning a promise", async () => {
    const options = { schema: { type: "string", errorMessage: "custom ${0}" }, allErrors: true }
    const result = schema(1, options, toContext(spectralContext({})))
    expect(result).toBeInstanceOf(Promise)
    expect(await same(1, options)).toContain("custom")
  })

  it("validates like Spectral", async () => {
    const cases: [unknown, unknown][] = [
      ["a", { schema: { type: "string" } }],
      [1, { schema: { type: "string" } }],
      [undefined, { schema: { type: "string" } }],
      [{ a: [1, "x"] }, { schema: { properties: { a: { items: { type: "number" } } } }, allErrors: true }],
      [{ a: 1 }, { schema: { oneOf: [{ required: ["b"] }, { required: ["c"] }] } }],
      [1, { schema: { $schema: "http://json-schema.org/draft-04/schema#", type: "string" } }],
      [1, { schema: { type: "string" }, dialect: "draft2020-12" }],
      [1, { schema: { type: "string" }, dialect: "draft2019-09" }],
      [1, { schema: { type: "string" }, dialect: "draft4" }],
      [1, { schema: { type: "string" }, dialect: "auto" }],
      ["a", { schema: { pattern: "(" } }],
      ["a", { schema: { type: "nope" } }],
    ]
    for (const [input, options] of cases) await same(input, options)
  })

  it("ignores missing references only on resolved rules", async () => {
    const options = { schema: { $ref: "#/definitions/missing" } }
    expect(await same(1, options, { resolved: true })).toBe("[]")
    expect(await same(1, options, { resolved: false })).toContain("can't resolve reference")
  })

  it("calls prepareResults and reports what it throws", async () => {
    await same(
      1,
      withPrepare((errors: { message: string }[]) => errors.forEach((e) => (e.message += "!"))),
    )
    await same(
      1,
      withPrepare(() => {
        throw new Error("broken")
      }),
    )
    expect(
      await same(
        1,
        withPrepare(() => {
          // oxlint-disable-next-line no-throw-literal -- a non-Error thrown value
          throw "not an error"
        }),
      ),
    ).toBe("throws")
  })

  it("validates its options", async () => {
    for (const invalid of [null, {}, { schema: 1 }, { schema: {}, dialect: "draft3", allErrors: 1, x: 1 }, []])
      expect(await same(1, invalid)).toMatch(/^throws/)
  })
})
