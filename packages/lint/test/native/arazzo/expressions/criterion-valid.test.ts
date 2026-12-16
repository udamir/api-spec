import { describe, expect, it } from "vite-plus/test"
import { criterionValid } from "../../../../src/native/arazzo/expressions/criterion-valid.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { flow, large, lines } from "../support.ts"

const criteria = (list: unknown[], version = "1.0.1") =>
  flow([{ stepId: "s", operationId: "o", successCriteria: list }], {}, version)

describe("criterion-valid", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(criterionValid)
  })

  it("checks each type's condition, with embedded expressions standing for a value", async () => {
    const list = [
      { condition: "$statusCode = 200" },
      { condition: "  " },
      { context: "$statusCode", condition: "^2(", type: "regex" },
      { context: "$statusCode", condition: "^{$inputs.pattern}$", type: "regex" },
      { context: "$response.body", condition: '$[?(@.status == "{$inputs.expectedStatus}")]', type: "jsonpath" },
      { context: "$response.body", condition: "$[?@.price > {$inputs.min}]", type: "jsonpath" },
      { context: "$response.body", condition: "/root/items[price > {$steps.p.outputs.min}]", type: "xpath" },
      {
        context: "$response.body",
        condition: "$..[",
        type: { type: "jsonpath", version: "draft-goessner-dispatch-jsonpath-00" },
      },
      { context: "$response.body", condition: "$..[", type: { type: "jsonpath", version: "rfc9535" } },
      { condition: 3 },
      { condition: "x", type: "custom" },
      { condition: "x", type: { type: 3 } },
    ]
    expect(await lines(criterionValid, criteria(list, "1.1.0"))).toEqual([
      'workflows.0.steps.0.successCriteria.0.condition Criterion of type "simple" has the unexpected character "="',
      'workflows.0.steps.0.successCriteria.1.condition Criterion of type "simple" has an empty "condition"',
      'workflows.0.steps.0.successCriteria.2.condition Criterion of type "regex" has the invalid regular expression "^2("',
      'workflows.0.steps.0.successCriteria.8.condition Criterion of type "jsonpath" has the invalid JSONPath query "$..["',
    ])
  })

  it("needs a context with a type, and a condition type for an expression type object", async () => {
    const list = [
      { condition: "$statusCode == 200", type: "simple" },
      { condition: "$.a", type: { type: "jsonpath", version: "draft-goessner-dispatch-jsonpath-00" } },
      { context: "$response.body", condition: "/a", type: { type: "jsonpointer", version: "rfc6901" } },
    ]
    expect(await lines(criterionValid, criteria(list))).toEqual([
      'workflows.0.steps.0.successCriteria.0 Criterion of type "simple" has no "context"',
      'workflows.0.steps.0.successCriteria.1 Criterion of type "jsonpath" has no "context"',
      'workflows.0.steps.0.successCriteria.2.type.type Criterion of type "jsonpointer" is not a condition type; allowed: "jsonpath" or "xpath"',
    ])
    expect(await lines(criterionValid, large())).toEqual([])
  })
})
