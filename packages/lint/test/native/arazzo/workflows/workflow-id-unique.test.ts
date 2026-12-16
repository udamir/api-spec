import { describe, expect, it } from "vite-plus/test"
import { workflowIdUnique } from "../../../../src/native/arazzo/workflows/workflow-id-unique.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, large, lines } from "../support.ts"

describe("workflow-id-unique", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(workflowIdUnique)
  })

  it("reports every later duplicate and skips workflows without an id", async () => {
    const steps = [{ stepId: "s", operationId: "o" }]
    const workflows = [{ workflowId: "a", steps }, { steps }, { workflowId: "a", steps }, { workflowId: "a", steps }]
    expect(await lines(workflowIdUnique, doc({ workflows }), {})).toEqual([
      'workflows.2.workflowId Workflow ID "a" is not unique',
      'workflows.3.workflowId Workflow ID "a" is not unique',
    ])
    expect(await lines(workflowIdUnique, large())).toEqual([])
  })
})
