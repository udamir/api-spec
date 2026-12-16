import { describe, expect, it } from "vite-plus/test"
import { stepTargetExactlyOne } from "../../../../src/native/arazzo/steps/step-target-exactly-one.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { flow, large, lines } from "../support.ts"

describe("step-target-exactly-one", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(stepTargetExactlyOne)
  })

  it("reports steps with no target or several, channelPath counting from 1.1", async () => {
    const steps = [{ stepId: "a" }, { channelPath: "x", operationPath: "y" }, { stepId: "c", channelPath: "x" }]
    expect(await lines(stepTargetExactlyOne, flow(steps))).toEqual([
      'workflows.0.steps.0 Step "a" has none of "operationId", "operationPath" or "workflowId"',
      'workflows.0.steps.2 Step "c" has none of "operationId", "operationPath" or "workflowId"',
    ])
    expect(await lines(stepTargetExactlyOne, flow(steps, {}, "1.1.0"))).toEqual([
      'workflows.0.steps.0 Step "a" has none of "operationId", "operationPath", "channelPath" or "workflowId"',
      'workflows.0.steps.1 Step has more than one of "operationPath" and "channelPath"',
    ])
    expect(await lines(stepTargetExactlyOne, large())).toEqual([])
  })
})
