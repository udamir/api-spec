import { describe, expect, it } from "vite-plus/test"
import { lintDocument } from "../../../../src/engine/embed.ts"
import { compilePreset } from "../../../../src/native/index.ts"
import { componentUsed } from "../../../../src/native/arazzo/structure/component-used.ts"
import { expectExamples } from "../../support/lint-with.ts"
import { doc, large, lines } from "../support.ts"

const components = {
  inputs: {
    used: { type: "object" },
    unused: { type: "object", properties: { a: { $ref: "#/components/inputs/unused" } } },
  },
  parameters: { used: { name: "a", in: "query", value: 1 }, unused: { name: "b", in: "query", value: 1 } },
  successActions: { used: { name: "a", type: "end" }, unused: { name: "b", type: "end" } },
  failureActions: {
    used: { name: "a", type: "end" },
    unused: { name: "b", type: "end", criteria: [{ condition: "$components.failureActions.unused" }] },
  },
  "x-other": { a: 1 },
}

describe("component-used (arazzo)", () => {
  it("behaves as its examples say", async () => {
    await expectExamples(componentUsed)
  })

  it("counts references from outside the components only", async () => {
    const workflows = [
      {
        workflowId: "w",
        inputs: { $ref: "#/components/inputs/used" },
        steps: [
          {
            stepId: "s",
            operationId: "o",
            parameters: [
              { reference: "$components.parameters.used" },
              { name: "c", in: "query", value: "$components.nothing" },
            ],
            onSuccess: [{ reference: "$components.successActions.used" }],
          },
        ],
        failureActions: [
          { reference: "$components.failureActions.used" },
          { reference: "$components.failureActions.used" },
        ],
      },
    ]
    expect(await lines(componentUsed, doc({ workflows, components }))).toEqual([
      'components.failureActions.unused Component "#/components/failureActions/unused" is not used',
      'components.inputs.unused Component "#/components/inputs/unused" is not used',
      'components.parameters.unused Component "#/components/parameters/unused" is not used',
      'components.successActions.unused Component "#/components/successActions/unused" is not used',
    ])
  })

  it("visits a value the document shares once", async () => {
    const shared = [{ reference: "$components.parameters.p" }]
    const data = {
      arazzo: "1.0.1",
      info: { title: "T", version: "1", description: "D" },
      sourceDescriptions: [{ name: "api", url: "api.yaml" }],
      workflows: [
        {
          workflowId: "w",
          steps: [
            { stepId: "a", operationId: "o", parameters: shared },
            { stepId: "b", operationId: "o", parameters: shared },
          ],
        },
      ],
      components: { parameters: { p: { name: "p", in: "query", value: 1 }, q: { name: "q", in: "query", value: 1 } } },
    }
    const ruleset = compilePreset({ specs: [componentUsed], byId: () => [componentUsed] }, "all")
    const results = await lintDocument({ data, source: "/ws/flow.arazzo.yaml" }, ruleset)
    expect(results.map((result) => `${result.path.join(".")} ${result.message}`)).toEqual([
      'components.parameters.q Component "#/components/parameters/q" is not used',
    ])
  })

  it("ignores a description without components or with component lists that are no maps", async () => {
    expect(await lines(componentUsed, doc())).toEqual([])
    expect(await lines(componentUsed, doc({ components: { parameters: [], inputs: [] } }))).toEqual([])
    expect(await lines(componentUsed, large())).toEqual([])
  })
})
