import type { ModelNode } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { arazzo1, arazzo1_0, arazzo1_1 } from "../../src/model/formats.ts"
import { buildModel } from "../../src/model/model.ts"

const kinds = (doc: unknown, formats = [arazzo1, arazzo1_0, arazzo1_1]): [string, string, unknown][] => {
  const model = buildModel(
    doc,
    formats.filter((format) => format(doc)),
  )
  const out: [string, string, unknown][] = []
  model.visit((node: ModelNode) => out.push([node.kind, node.pointer(), node.get("name")]))
  return out
}

const workflow = {
  workflowId: "w",
  inputs: { type: "object", properties: { a: { type: "string" } } },
  parameters: [{ name: "p", in: "query", value: 1 }, { reference: "$components.parameters.c" }],
  steps: [
    {
      stepId: "s",
      operationId: "op",
      successCriteria: [{ condition: "$statusCode == 200" }],
      onSuccess: [
        { name: "next", type: "end", criteria: [{ condition: "x" }] },
        { reference: "$components.successActions.a" },
      ],
      onFailure: [{ name: "retry", type: "retry" }, { type: "end" }],
      requestBody: { payload: {}, replacements: [{ target: "/a", value: 1 }] },
      outputs: { id: "$response.body#/id", picked: { context: "$response.body", selector: "$.id", type: "jsonpath" } },
    },
  ],
  successActions: [{ name: "done", type: "end" }],
  failureActions: [{ name: "fail", type: "end" }],
}

const document = (version: string) => ({
  arazzo: version,
  info: { title: "T", version: "1" },
  sourceDescriptions: [{ name: "api", type: "openapi", url: "a.yaml" }],
  workflows: [workflow],
  components: {
    inputs: { in: { type: "string" } },
    parameters: { c: { name: "c", in: "header", value: 1 } },
    successActions: { a: { name: "a", type: "end" } },
    failureActions: { f: { name: "f", type: "end" } },
  },
})

describe("Arazzo kind tree", () => {
  it("types the objects of an Arazzo 1.0 description", () => {
    expect(kinds(document("1.0.1"))).toEqual([
      ["arazzo:Document", "", "T"],
      ["arazzo:Info", "/info", undefined],
      ["arazzo:SourceDescription", "/sourceDescriptions/0", "api"],
      ["arazzo:Workflow", "/workflows/0", "w"],
      ["arazzo:Schema", "/workflows/0/inputs", undefined],
      ["arazzo:Schema", "/workflows/0/inputs/properties/a", "a"],
      ["arazzo:Parameter", "/workflows/0/parameters/0", "p"],
      ["arazzo:ReusableObject", "/workflows/0/parameters/1", undefined],
      ["arazzo:Step", "/workflows/0/steps/0", "s"],
      ["arazzo:Criterion", "/workflows/0/steps/0/successCriteria/0", undefined],
      ["arazzo:SuccessAction", "/workflows/0/steps/0/onSuccess/0", "next"],
      ["arazzo:Criterion", "/workflows/0/steps/0/onSuccess/0/criteria/0", undefined],
      ["arazzo:ReusableObject", "/workflows/0/steps/0/onSuccess/1", undefined],
      ["arazzo:FailureAction", "/workflows/0/steps/0/onFailure/0", "retry"],
      ["arazzo:ReusableObject", "/workflows/0/steps/0/onFailure/1", undefined],
      ["arazzo:RequestBody", "/workflows/0/steps/0/requestBody", undefined],
      ["arazzo:Replacement", "/workflows/0/steps/0/requestBody/replacements/0", undefined],
      ["arazzo:SuccessAction", "/workflows/0/successActions/0", "done"],
      ["arazzo:FailureAction", "/workflows/0/failureActions/0", "fail"],
      ["arazzo:Components", "/components", undefined],
      ["arazzo:Schema", "/components/inputs/in", "in"],
      ["arazzo:Parameter", "/components/parameters/c", "c"],
      ["arazzo:SuccessAction", "/components/successActions/a", "a"],
      ["arazzo:FailureAction", "/components/failureActions/f", "f"],
    ])
  })

  it("types the Selector Objects and action parameters of Arazzo 1.1", () => {
    const doc = document("1.1.0")
    const step = doc.workflows[0]?.steps[0]
    Object.assign(step?.onSuccess[0] ?? {}, {
      parameters: [{ name: "x", value: { context: "$a", selector: "b", type: "jsonpath" } }],
    })
    Object.assign(step?.requestBody.replacements[0] ?? {}, {
      value: { selector: "/a", context: "$b", type: "jsonpointer" },
    })
    const found = kinds(doc).filter(([kind]) => kind === "arazzo:Selector" || kind === "arazzo:ActionParameter")
    expect(found).toEqual([
      ["arazzo:ActionParameter", "/workflows/0/steps/0/onSuccess/0/parameters/0", "x"],
      ["arazzo:Selector", "/workflows/0/steps/0/onSuccess/0/parameters/0/value", undefined],
      ["arazzo:Selector", "/workflows/0/steps/0/requestBody/replacements/0/value", undefined],
      ["arazzo:Selector", "/workflows/0/steps/0/outputs/picked", undefined],
    ])
  })

  it("uses the 1.1 tree for Arazzo 1.x without a known minor", () => {
    expect(buildModel({ arazzo: "1.0.x" }, [arazzo1]).version).toBe("1")
    expect(kinds({ arazzo: "1.0.x", workflows: [{ workflowId: "w" }] })).toEqual([
      ["arazzo:Document", "", undefined],
      ["arazzo:Workflow", "/workflows/0", "w"],
    ])
  })
})
