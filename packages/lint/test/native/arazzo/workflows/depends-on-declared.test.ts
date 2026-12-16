import { describe, expect, it } from "vite-plus/test"
import { dependsOnDeclared } from "../../../../src/native/arazzo/workflows/depends-on-declared.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, large, lines } from "../support.ts"

const sources = [
  { name: "api", url: "api.yaml" },
  { name: "flows", url: "flows.arazzo.yaml", type: "arazzo" },
]

describe("depends-on-declared", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(dependsOnDeclared)
  })

  it("checks workflow dependencies against workflows and source descriptions", async () => {
    const workflows = [
      { workflowId: "a", steps: [{ stepId: "s", operationId: "o" }] },
      {
        workflowId: "b",
        dependsOn: ["a", "c", "$sourceDescriptions.flows.x", "$sourceDescriptions.other.x", "$sourceDescriptions", 7],
        steps: [{ stepId: "s", operationId: "o" }],
      },
      { dependsOn: ["zz"], steps: [{ stepId: "s", operationId: "o" }] },
    ]
    expect(await lines(dependsOnDeclared, doc({ sourceDescriptions: sources, workflows }))).toEqual([
      'workflows.1.dependsOn.1 Workflow "b" depends on "c", which is not declared',
      'workflows.1.dependsOn.3 Workflow "b" depends on "$sourceDescriptions.other.x", which is not declared',
      'workflows.1.dependsOn.4 Workflow "b" depends on "$sourceDescriptions", which is not declared',
      'workflows.2.dependsOn.0 Workflow depends on "zz", which is not declared',
    ])
  })

  it("checks step dependencies against steps of this and other workflows and source descriptions (1.1)", async () => {
    const workflows = [
      { workflowId: "a", steps: [{ stepId: "x", operationId: "o" }] },
      {
        workflowId: "b",
        steps: [
          { stepId: "y", operationId: "o" },
          {
            stepId: "z",
            operationId: "o",
            dependsOn: [
              "y",
              "x",
              "$workflows.a.steps.x",
              "$workflows.a.steps.y",
              "$workflows.c.steps.x",
              "$sourceDescriptions.flows.f.steps.s",
              "$sourceDescriptions.nope.f.steps.s",
              "$steps.y",
            ],
          },
          { operationId: "o", dependsOn: ["q"] },
        ],
      },
    ]
    expect(await lines(dependsOnDeclared, doc({ sourceDescriptions: sources, workflows }, "1.1.0"))).toEqual([
      'workflows.1.steps.1.dependsOn.1 Step "z" depends on "x", which is not declared',
      'workflows.1.steps.1.dependsOn.3 Step "z" depends on "$workflows.a.steps.y", which is not declared',
      'workflows.1.steps.1.dependsOn.4 Step "z" depends on "$workflows.c.steps.x", which is not declared',
      'workflows.1.steps.1.dependsOn.6 Step "z" depends on "$sourceDescriptions.nope.f.steps.s", which is not declared',
      'workflows.1.steps.1.dependsOn.7 Step "z" depends on "$steps.y", which is not declared',
      'workflows.1.steps.2.dependsOn.0 Step depends on "q", which is not declared',
    ])
    expect(await lines(dependsOnDeclared, large())).toEqual([])
  })
})
