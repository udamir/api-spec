import { describe, expect, it } from "vite-plus/test"
import { actionTargetDeclared } from "../../../../src/native/arazzo/workflows/action-target-declared.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, large, lines } from "../support.ts"

describe("action-target-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(actionTargetDeclared)
  })

  it("checks step and workflow targets of inline, workflow-level and component actions", async () => {
    const text = doc({
      sourceDescriptions: [{ name: "api", url: "api.yaml" }],
      workflows: [
        {
          workflowId: "w",
          steps: [
            {
              stepId: "s",
              operationId: "o",
              parameters: [{ reference: "$components.parameters.p" }],
              onSuccess: [
                { name: "a", type: "goto", stepId: "s" },
                { name: "b", type: "goto", stepId: "t" },
                { type: "goto", workflowId: "v" },
                { name: "c", type: "goto", workflowId: "$sourceDescriptions.api.x" },
                { name: "d", type: "goto", workflowId: "$sourceDescriptions.no.x" },
                { name: "e", type: "goto", workflowId: "$x" },
                { reference: "$components.successActions.go" },
                { reference: "$components.successActions.none" },
              ],
            },
          ],
          failureActions: [
            { name: "f", type: "goto", workflowId: "w" },
            { reference: "$components.failureActions.back" },
          ],
        },
        { steps: [{ stepId: "q", operationId: "o", onFailure: [{ name: "g", type: "goto", stepId: "z" }] }] },
      ],
      components: {
        parameters: { p: { name: "p", in: "query", value: 1, stepId: "nope" } },
        successActions: { go: { name: "go", type: "goto", stepId: "elsewhere", workflowId: "missing" } },
        failureActions: { back: { name: "back", type: "goto", stepId: "s" } },
      },
    })
    expect(await lines(actionTargetDeclared, text)).toEqual([
      'components.successActions.go.workflowId Action "go" goes to workflow "missing", which is not declared',
      'workflows.0.steps.0.onSuccess.1.stepId Action "b" goes to step "t", which workflow "w" does not have',
      'workflows.0.steps.0.onSuccess.2.workflowId Action goes to workflow "v", which is not declared',
      'workflows.0.steps.0.onSuccess.4.workflowId Action "d" goes to workflow "$sourceDescriptions.no.x", which is not declared',
      'workflows.0.steps.0.onSuccess.5.workflowId Action "e" goes to workflow "$x", which is not declared',
      'workflows.0.steps.0.onSuccess.6 Action "go" goes to step "elsewhere", which workflow "w" does not have',
      'workflows.1.steps.0.onFailure.0.stepId Action "g" goes to step "z", which its workflow does not have',
    ])
    expect(await lines(actionTargetDeclared, large())).toEqual([])
  })
})
