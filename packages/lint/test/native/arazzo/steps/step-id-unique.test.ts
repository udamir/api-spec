import { describe, expect, it } from "vite-plus/test"
import { stepIdUnique } from "../../../../src/native/arazzo/steps/step-id-unique.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, large, lines } from "../support.ts"

describe("step-id-unique", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(stepIdUnique)
  })

  it("reports later duplicates per workflow, case-sensitively, with or without a workflow id", async () => {
    const steps = [
      { stepId: "a", operationId: "o" },
      { stepId: "A", operationId: "o" },
      { operationId: "o" },
      { stepId: "a", operationId: "o" },
    ]
    expect(await lines(stepIdUnique, doc({ workflows: [{ workflowId: "w", steps }, { steps }] }))).toEqual([
      'workflows.0.steps.3.stepId Step ID "a" is not unique in workflow "w"',
      'workflows.1.steps.3.stepId Step ID "a" is not unique',
    ])
    expect(await lines(stepIdUnique, large())).toEqual([])
  })
})
