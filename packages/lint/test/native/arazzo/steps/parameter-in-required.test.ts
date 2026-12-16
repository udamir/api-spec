import { describe, expect, it } from "vite-plus/test"
import { parameterInRequired } from "../../../../src/native/arazzo/steps/parameter-in-required.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, large, lines } from "../support.ts"

describe("parameter-in-required", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(parameterInRequired)
  })

  it("checks inline and reusable parameters of operation steps and of workflows with operation steps", async () => {
    const parameters = [
      { name: "a", value: 1 },
      { value: 1 },
      { reference: "$components.parameters.noIn" },
      { reference: "$components.parameters.withIn" },
      { reference: "$components.parameters.missing" },
      { name: "b", in: "query", value: 1 },
      "text",
    ]
    const text = doc({
      workflows: [
        {
          workflowId: "w",
          parameters: [{ name: "wp", value: 1 }],
          steps: [
            { stepId: "s", operationPath: "{$sourceDescriptions.api.url}#/paths/~1a/get", parameters },
            { stepId: "t", workflowId: "v", operationId: "o", parameters: [{ name: "c", value: 1 }] },
            {
              stepId: "u",
              channelPath: "{$sourceDescriptions.api.url}#/channels/a",
              parameters: [{ name: "d", value: 1 }],
            },
            { stepId: "x", parameters: [{ name: "e", value: 1 }] },
          ],
        },
        { workflowId: "v", parameters: [{ name: "vp", value: 1 }], steps: [{ stepId: "u", workflowId: "w" }] },
      ],
      components: { parameters: { noIn: { name: "n", value: 1 }, withIn: { name: "m", in: "header", value: 1 } } },
    })
    expect(await lines(parameterInRequired, text)).toEqual([
      'workflows.0.parameters.0 Parameter "wp" has no "in", which an operation step needs',
      'workflows.0.steps.0.parameters.0 Parameter "a" has no "in", which an operation step needs',
      'workflows.0.steps.0.parameters.1 Parameter has no "in", which an operation step needs',
      'workflows.0.steps.0.parameters.2 Parameter "n" has no "in", which an operation step needs',
      'workflows.0.steps.2.parameters.0 Parameter "d" has no "in", which an operation step needs',
    ])
    expect(await lines(parameterInRequired, large())).toEqual([])
  })
})
