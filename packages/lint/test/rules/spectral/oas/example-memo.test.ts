// oasExample's memo key: calls on the same node with the same key give the same results relative to `context.path`
// (the engine answers repeats from its memo), whether the schema validates in place or as Spectral's copy.

import type { FunctionResult, JsonPath } from "../../../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { spectralContext, toContext } from "../../oracle.ts"
import { oasExample } from "../../../../src/rules/spectral/oas/example.ts"
import { scopeKey } from "@api-spec/jv/internal"

const schema = {
  type: "object",
  required: ["id", "secret"],
  properties: { id: { type: "integer", readOnly: true }, secret: { type: "string", writeOnly: true } },
}
const media = { schema, example: { name: 1 } }
const object = { ...schema, example: { id: "x" }, default: {} }

/** One shared media type and one shared schema at request, response and other places of one document. */
const PLACES: readonly JsonPath[] = [
  ["components", "x", "m"],
  ["components", "requestBodies", "b", "content", "m"],
  ["paths", "/a", "post", "requestBody", "content", "m"],
  ["paths", "/a", "post", "responses", "200", "content", "m"],
  ["components", "responses", "r", "content", "m"],
  ["responses", "r", "content", "m"],
  ["paths", "/b", "get", "responses", "200", "content", "m"],
]

const place = (root: Record<string, unknown>, path: JsonPath, value: unknown): void => {
  let at = root
  for (const segment of path.slice(0, -1)) at = (at[String(segment)] ??= {}) as Record<string, unknown>
  at[String(path.at(-1))] = value
}

const relative = (results: readonly FunctionResult[], prefix: JsonPath): unknown[] =>
  results.map((result) => {
    expect(result.path?.slice(0, prefix.length)).toEqual(prefix)
    return { ...result, path: result.path?.slice(prefix.length) }
  })

const resultsAt = async (data: unknown, path: JsonPath, input: object, options: object): Promise<unknown[]> => {
  const context = toContext(spectralContext({ data, resolved: data, path: [...path], formats: ["oas3", "oas3_0"] }))
  const out = (await oasExample(input, options, context)) ?? []
  return relative([...out], path)
}

describe("oasExample's memo key", () => {
  it("names the request and response prefixes of both OpenAPI versions", () => {
    expect(PLACES.map(scopeKey)).toEqual(["", "q", "q", "rs", "s", "r", "rs"])
    expect(oasExample.memoKey).toBe(scopeKey)
  })

  it.each([
    ["media", media, { schemaField: "schema", oasVersion: 3, type: "media" }],
    ["schema", object, { schemaField: "$", oasVersion: 3, type: "schema" }],
  ] as const)("gives the same relative results for places with the same key: %s", async (_name, input, options) => {
    const data: Record<string, unknown> = { openapi: "3.0.3" }
    for (const path of PLACES) place(data, path, input)
    const byKey = new Map<string, unknown[][]>()
    for (const path of PLACES) {
      const key = scopeKey(path)
      byKey.set(key, [...(byKey.get(key) ?? []), await resultsAt(data, path, input, options)])
      const copy = await resultsAt(undefined, path, input, options)
      expect(copy).toEqual(byKey.get(key)?.[0])
    }
    for (const outcomes of byKey.values()) for (const other of outcomes) expect(other).toEqual(outcomes[0])
    expect(byKey.get("")?.[0]?.length).toBeGreaterThan(0)
  })
})
