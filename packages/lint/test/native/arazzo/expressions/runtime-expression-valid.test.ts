import { describe, expect, it } from "vite-plus/test"
import { runtimeExpressionValid } from "../../../../src/native/arazzo/expressions/runtime-expression-valid.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, large, lines } from "../support.ts"

const rule = runtimeExpressionValid

describe("runtime-expression-valid", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(rule)
  })

  it("checks expression fields, constants that start with an expression prefix and embedded expressions", async () => {
    const step = {
      stepId: "s",
      operationId: "$sourceDescriptions.api",
      operationPath: "{$sourceDescriptions.api.url}#/paths/~1a/get",
      parameters: [
        { name: "a", in: "query", value: "$inputs" },
        { name: "b", in: "query", value: "$USD 5" },
        { name: "c", in: "header", value: "Bearer {$inputs.token} {$nope}" },
        { name: "d", in: "query", value: { deep: ["{$url", 3, { e: "$statusCode.x" }] } },
        { reference: "{$components.parameters.p}", value: "$url" },
        { reference: "components.parameters.p" },
      ],
      requestBody: {
        payload: '{"id": "{$inputs.id}", "bad": "{$inputs.}"}',
        replacements: [{ target: "/a", value: "$request.query" }],
      },
      successCriteria: [
        { context: "$response.bdy", condition: "$.a", type: "jsonpath" },
        { context: "$response.body", condition: "$[?@.a == {$wrong}]", type: { type: "jsonpath", version: "rfc9535" } },
        { condition: "$statusCode == 200 {$wrong}" },
      ],
      onSuccess: [{ name: "n", type: "goto", workflowId: "$sourceDescriptions" }],
      onFailure: [{ name: "f", type: "goto", workflowId: "w" }],
      outputs: { a: "$response.body#/a", b: "response.body", c: 3 },
    }
    const text = doc({
      workflows: [
        { workflowId: "w", dependsOn: ["$workflows", "w"], steps: [step], outputs: { o: "{$steps.s.outputs.a}" } },
      ],
    })
    expect(await lines(rule, text)).toEqual([
      'workflows.0.dependsOn.0 "$workflows" is not a valid runtime expression: expected "." after "$workflows"',
      'workflows.0.steps.0.onSuccess.0.workflowId "$sourceDescriptions" is not a valid runtime expression: expected "." after "$sourceDescriptions"',
      'workflows.0.steps.0.outputs.b "response.body" is not a valid runtime expression: it does not start with "$"',
      'workflows.0.steps.0.parameters.0.value "$inputs" is not a valid runtime expression: expected "." after "$inputs"',
      'workflows.0.steps.0.parameters.2.value "$nope" is not a valid runtime expression: "$nope" is not a runtime expression prefix',
      'workflows.0.steps.0.parameters.3.value.deep.0 "{$url" is not a valid runtime expression: no "}" closes it',
      'workflows.0.steps.0.parameters.3.value.deep.2.e "$statusCode.x" is not a valid runtime expression: nothing may follow "$statusCode"',
      'workflows.0.steps.0.parameters.5.reference "components.parameters.p" is not a valid runtime expression: it does not start with "$"',
      'workflows.0.steps.0.requestBody.replacements.0.value "$request.query" is not a valid runtime expression: expected "header.", "query.", "path." or "body" after "$request."',
      'workflows.0.steps.0.successCriteria.0.context "$response.bdy" is not a valid runtime expression: expected "header.", "query.", "path." or "body" after "$response."',
      'workflows.0.steps.0.successCriteria.1.condition "$wrong" is not a valid runtime expression: "$wrong" is not a runtime expression prefix',
    ])
  })

  it("uses the 1.1 grammar for 1.1 descriptions and checks Selector contexts there", async () => {
    const step = {
      stepId: "s",
      channelPath: "{$sourceDescriptions.api.url}#/channels/{$inputs.}",
      parameters: [{ name: "a", in: "query", value: { context: "$inputs.a b", selector: "$.a", type: "jsonpath" } }],
      requestBody: { payload: "{$inputs.}" },
      outputs: { a: { context: "$self", selector: "/a", type: "jsonpointer" } },
    }
    const text = doc({ workflows: [{ workflowId: "w", steps: [step] }] }, "1.1.0")
    expect(await lines(rule, text)).toEqual([
      'workflows.0.steps.0.channelPath "$inputs." is not a valid runtime expression: input name is empty',
      'workflows.0.steps.0.parameters.0.value.context "$inputs.a b" is not a valid runtime expression: input name "a b" has characters other than letters, digits, ".", "-" and "_"',
      'workflows.0.steps.0.requestBody.payload "$inputs." is not a valid runtime expression: input name is empty',
    ])
    expect(await lines(rule, large())).toEqual([])
  })
})
