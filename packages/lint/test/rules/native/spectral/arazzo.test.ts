import { describe, expect, it } from "vite-plus/test"
import { run } from "../../native-meta-support.ts"
import {
  stepDescription,
  stepOperationPath,
  stepStepId,
  workflowDescription,
  workflowSummary,
  workflowWorkflowId,
} from "../../../../src/rules/native/spectral/arazzo.ts"

const arazzo = (workflows: unknown): unknown => ({
  arazzo: "1.0.1",
  info: { title: "T", version: "1" },
  sourceDescriptions: [{ name: "s", url: "s.yaml" }],
  workflows,
})

const ID = '"^[A-Za-z0-9_\\-]+$"'

describe("workflows and steps", () => {
  const data = arazzo([
    { workflowId: "bad id", summary: "s", steps: [{ stepId: "s1", description: "d", operationPath: "p" }, "a b", 7] },
    "not an object",
    { workflowId: "ok", description: "", steps: [{ stepId: { $ref: "#/x" } }] },
  ])

  it("report missing descriptions and summaries (a value that is not an object is the value checked)", () => {
    expect(run(workflowDescription, data)).toEqual([
      '/workflows/0 Workflow has no "description"',
      '/workflows/2/description Workflow has no "description"',
    ])
    expect(run(workflowSummary, data)).toEqual(['/workflows/2 Workflow has no "summary"'])
    expect(run(stepDescription, data)).toEqual(['/workflows/2/steps/0 Step has no "description"'])
  })

  it("report ids outside the pattern option", () => {
    expect(run(workflowWorkflowId, data)).toEqual([
      `/workflows/0/workflowId Workflow ID #{{print("value")}} does not match ${ID}`,
      `/workflows/1 Workflow ID #{{print("value")}} does not match ${ID}`,
    ])
    expect(run(stepStepId, { ...(data as object), x: "bad ref" })).toEqual([
      `/workflows/0/steps/1 Step ID #{{print("value")}} does not match ${ID}`,
      `/x Step ID #{{print("value")}} does not match ${ID}`,
    ])
    expect(run(workflowWorkflowId, data, { options: { pattern: "/^[a-z]+$/i" } })).toEqual([
      '/workflows/0/workflowId Workflow ID #{{print("value")}} does not match "/^[a-z]+$/i"',
      '/workflows/1 Workflow ID #{{print("value")}} does not match "/^[a-z]+$/i"',
    ])
    expect(() => run(workflowWorkflowId, data, { options: { pattern: "(" } })).toThrow(
      '"pattern" must be a regular expression',
    )
  })

  it("reports operationPath, and steps that are truthy values", () => {
    expect(run(stepOperationPath, data)).toEqual([
      '/workflows/0/steps/0/operationPath Step has "operationPath"; use "operationId"',
      '/workflows/0/steps/1 Step has "operationPath"; use "operationId"',
      '/workflows/0/steps/2 Step has "operationPath"; use "operationId"',
    ])
  })
})
