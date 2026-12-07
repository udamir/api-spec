import { describe, expect, it } from "vite-plus/test"
import { oas30, oas31, REDOCLY, run, runTreeRule } from "../../../native-c4c-support.ts"
import type {
  NativeRuleImplementation,
  NativeRuleRequest,
} from "../../../../../src/rules/native/schema/implementation.ts"
import { validMediaExample } from "../../../../../src/rules/native/schema/examples/media-examples.ts"
import { validSchemaExample } from "../../../../../src/rules/native/schema/examples/schema-examples.ts"

const NATIVE: NativeRuleRequest = { profile: "native", options: {}, facets: [null] }

/**
 * The rule on its own copy of the document (its own example validator, the engine's schema positions and memo) gives
 * the reports of a run on another copy.
 */
const alone = (implementation: NativeRuleImplementation, data: unknown, request: Partial<NativeRuleRequest> = {}) => {
  const other = run(implementation, structuredClone(data), request)
  const tree = runTreeRule(implementation.create({ ...NATIVE, ...request }), structuredClone(data))
  expect(tree.toSorted()).toEqual(other.toSorted())
  return tree
}

const pet = {
  type: "object",
  required: ["id", "name"],
  properties: { id: { type: "integer", readOnly: true }, name: { type: "string" }, tags: { type: "array" } },
}
const shared = { name: "x", extra: 1 }
const document = oas30(
  { Pet: pet, Strict: { ...pet, example: { id: "1", name: "n", more: true } } },
  {
    "/a": {
      post: {
        requestBody: {
          content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: shared } },
        },
        responses: {
          "200": {
            description: "",
            content: { "application/json": { schema: { $ref: "#/components/schemas/Pet" }, example: shared } },
          },
        },
      },
    },
  },
  {
    "x-webhooks": {
      hook: { post: { requestBody: { content: { "a/b": { schema: { type: "string" }, example: 1 } } } } },
    },
  },
)

describe("example rules on the tree engine alone", () => {
  it("valid-media-example: native, closed natively, Redocly with `x-webhooks`", () => {
    expect(alone(validMediaExample, document)).toHaveLength(1)
    expect(alone(validMediaExample, document, { options: { allowAdditionalProperties: false } })).toHaveLength(2)
    expect(alone(validMediaExample, document, { ...REDOCLY, facets: ["media-type", "x-webhooks"] })).toContain(
      "/x-webhooks/hook/post/requestBody/content/a/b/example Example value must conform to the schema: type must be string. </x-webhooks/hook/post/requestBody/content/a/b>",
    )
  })

  it("an object written at several places is checked once, `x-webhooks` first; sites without examples skipped", () => {
    const media = { schema: { type: "string" }, example: 1 }
    const body = { content: { "a/b": media } }
    const hook = (requestBody: unknown) => ({
      post: { requestBody, responses: { "200": { description: "", ...body } } },
    })
    const data = oas30(
      {},
      { "/a": { post: { requestBody: body } } },
      {
        "x-webhooks": { one: hook(body), two: hook(body), three: hook({ content: { "c/d": { schema: {} } } }) },
      },
    )
    expect(alone(validMediaExample, data, { ...REDOCLY, facets: ["media-type", "x-webhooks"] })).toEqual([
      "/x-webhooks/one/post/requestBody/content/a/b/example Example value must conform to the schema: type must be string. </x-webhooks/one/post/requestBody/content/a/b>",
    ])
  })

  it("Redocly's parameter alias has its own page", () => {
    const rule = validMediaExample.create({ ...NATIVE, profile: "redocly", alias: "no-invalid-parameter-examples" })
    expect(rule.documentationUrl).toMatch(/no-invalid-parameter-examples$/)
  })

  it("a header outside a response has no scope", () => {
    const data = {
      ...(oas30({}) as object),
      components: { headers: { H: { schema: { type: "integer" }, example: "x" } } },
    }
    expect(alone(validMediaExample, data, { facets: ["header"] })).toEqual([
      '/components/headers/H/example Example does not match the schema: "example" property type must be integer',
    ])
  })

  it("valid-schema-example: native facets, Redocly closed objects", () => {
    expect(alone(validSchemaExample, document)).toHaveLength(1)
    expect(alone(validSchemaExample, document, { facets: ["default"] })).toEqual([])
    expect(alone(validSchemaExample, document, REDOCLY)).toHaveLength(2)
    expect(alone(validSchemaExample, oas31({ S: { type: "string", examples: [1] } }), REDOCLY)).toHaveLength(1)
  })
})
