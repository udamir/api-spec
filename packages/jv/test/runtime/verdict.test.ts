// The error pass decides anyOf, oneOf and contains by a verdict run where no errorMessage can see the errors of their
// branches: every outcome against Ajv with ajv-errors (Spectral's allErrors instances).

import { describe, it } from "vite-plus/test"
import { expectParity } from "../oracle.ts"

const values = [
  {},
  { id: 1 },
  { id: 1, next: { id: 2 } },
  { next: {} },
  { next: 3 },
  "ab",
  "abcd",
  5,
  [1],
  ["a", 2],
  [],
]

/** A recursive definition: Ajv calls it as a function instead of inlining it. */
const node = (errorMessage: unknown): object => ({
  type: "object",
  required: ["id"],
  properties: { next: { $ref: "#/definitions/node" } },
  errorMessage,
})

describe("composites in the error pass", () => {
  it("decides by a verdict run without errorMessage anywhere", () => {
    expectParity({ anyOf: [{ type: "string", minLength: 3 }, { type: "number" }], maxLength: 3 }, values)
    expectParity({ oneOf: [{ type: "string" }, { minLength: 3 }], minLength: 2 }, values)
    expectParity({ contains: { type: "number" }, maxItems: 1 }, values)
    expectParity(
      { anyOf: [{ oneOf: [{ type: "string" }, { type: "number" }] }, { type: "array" }], minLength: 3 },
      values,
    )
  })

  it("decides by a verdict run with errorMessage only outside the branches", () => {
    expectParity({ anyOf: [{ type: "string", minLength: 3 }, { type: "number" }], errorMessage: "neither" }, values)
    expectParity(
      { type: "array", contains: { type: "number" }, maxItems: 1, errorMessage: { maxItems: "too many" } },
      values,
    )
    expectParity(
      { oneOf: [{ $ref: "#/definitions/node" }, { type: "string" }], definitions: { node: node("bad node") } },
      values,
    )
  })

  it("collects every branch where an errorMessage could take earlier errors", () => {
    expectParity({ anyOf: [{ type: "string", minLength: 3, errorMessage: "short" }, { type: "number" }] }, values)
    expectParity({ contains: { type: "number", errorMessage: "no number" }, maxItems: 1 }, values)
    expectParity(
      {
        anyOf: [{ $ref: "#/definitions/leaf" }, { type: "number" }],
        definitions: { leaf: { type: "string", errorMessage: "leaf" } },
      },
      values,
    )
    expectParity(
      {
        oneOf: [{ $ref: "#/definitions/node" }, { type: "string" }],
        definitions: { node: node({ properties: { next: "bad next" } }) },
      },
      values,
    )
  })

  it("collects every branch below a dynamic reference", () => {
    const tree = {
      $id: "https://example.com/tree",
      $dynamicAnchor: "node",
      type: "object",
      anyOf: [{ required: ["id"] }, { properties: { next: { $dynamicRef: "#node" } }, required: ["next"] }],
      errorMessage: "bad tree",
    }
    expectParity(tree, values, ["draft2020-12"])
  })
})
