import type { ModelNode } from "../../src/core/index.ts"
import { describe, expect, it } from "vite-plus/test"
import { arazzoTree } from "../../src/kinds/tree-arazzo.ts"
import { arazzo1, arazzo1_0, arazzo1_1 } from "../../src/model/formats.ts"
import { buildModel } from "../../src/model/model.ts"

const kinds = (doc: unknown): [string, string][] => {
  const formats = [arazzo1, arazzo1_0, arazzo1_1].filter((format) => format(doc))
  const out: [string, string][] = []
  buildModel(doc, formats).visit((node: ModelNode) => out.push([node.kind, node.pointer()]))
  return out
}

const document = (version: string, step: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  arazzo: version,
  info: { title: "T", version: "1" },
  sourceDescriptions: [{ name: "api", url: "api.yaml", type: "openapi" }],
  workflows: [{ workflowId: "w", steps: [{ stepId: "s", operationId: "op", ...step }], ...extra }],
})

describe("arazzoTree", () => {
  it("builds the document position with its labels and name source", () => {
    const root = arazzoTree(0)
    expect(root.kind).toBe("arazzo:Document")
    expect(root.labels).toEqual(["Api"])
    expect(root.name).toBe("infoTitle")
  })

  it("types a list item with a reference as a Reusable Object, any other item as the listed object", () => {
    const doc = document("1.0.1", {
      parameters: [{ reference: "$components.parameters.p" }, { name: "q", in: "query", value: 1 }, "text"],
      onSuccess: [{ reference: null }, { name: "end", type: "end" }],
    })
    expect(kinds(doc).filter(([, path]) => path.includes("/steps/0/"))).toEqual([
      ["arazzo:ReusableObject", "/workflows/0/steps/0/parameters/0"],
      ["arazzo:Parameter", "/workflows/0/steps/0/parameters/1"],
      ["arazzo:ReusableObject", "/workflows/0/steps/0/onSuccess/0"],
      ["arazzo:SuccessAction", "/workflows/0/steps/0/onSuccess/1"],
    ])
  })

  it("has no Selector Objects or action parameters in 1.0, and expression types only at criteria", () => {
    const doc = document("1.0.1", {
      outputs: { a: { context: "$response.body", selector: "$.a", type: "jsonpath" } },
      onFailure: [{ name: "f", type: "end", parameters: [{ name: "x", value: 1 }] }],
      successCriteria: [{ context: "$response.body", condition: "$.a", type: { type: "jsonpath", version: "v" } }],
    })
    expect(kinds(doc).map(([kind]) => kind)).not.toContain("arazzo:Selector")
    expect(kinds(doc).map(([kind]) => kind)).not.toContain("arazzo:ActionParameter")
    expect(kinds(doc).filter(([kind]) => kind === "arazzo:ExpressionType")).toEqual([
      ["arazzo:ExpressionType", "/workflows/0/steps/0/successCriteria/0/type"],
    ])
  })

  it("types Selector Objects by position in 1.1: every object of outputs, objects with a selector elsewhere", () => {
    const doc = document(
      "1.1.0",
      {
        parameters: [
          { name: "a", in: "query", value: { context: "$response.body", selector: "/a", type: "jsonpointer" } },
          { name: "b", in: "query", value: { constant: true } },
          { name: "c", in: "query", value: "$inputs.c" },
        ],
        requestBody: {
          replacements: [
            { target: "/a", targetSelectorType: { type: "jsonpointer", version: "rfc6901" }, value: [1] },
            {
              target: "/b",
              targetSelectorType: "jsonpointer",
              value: { selector: "$.b", context: "$x", type: "jsonpath" },
            },
          ],
        },
        outputs: { a: "$response.body", b: { context: "$response.body" } },
        successCriteria: [
          { context: "$response.body", condition: "$.a", type: { type: "jsonpath", version: "rfc9535" } },
        ],
      },
      {
        outputs: {
          o: { context: "$steps.s.outputs.b", selector: "$.x", type: { type: "jsonpath", version: "rfc9535" } },
        },
      },
    )
    expect(kinds(doc).filter(([kind]) => kind === "arazzo:Selector" || kind === "arazzo:ExpressionType")).toEqual([
      ["arazzo:Selector", "/workflows/0/steps/0/parameters/0/value"],
      ["arazzo:ExpressionType", "/workflows/0/steps/0/requestBody/replacements/0/targetSelectorType"],
      ["arazzo:Selector", "/workflows/0/steps/0/requestBody/replacements/1/value"],
      ["arazzo:Selector", "/workflows/0/steps/0/outputs/b"],
      ["arazzo:ExpressionType", "/workflows/0/steps/0/successCriteria/0/type"],
      ["arazzo:Selector", "/workflows/0/outputs/o"],
      ["arazzo:ExpressionType", "/workflows/0/outputs/o/type"],
    ])
  })

  it("types action parameters in 1.1, reusable ones included", () => {
    const doc = document("1.1.0", {
      onFailure: [
        {
          name: "f",
          type: "goto",
          workflowId: "w",
          parameters: [{ name: "x", value: 1 }, { reference: "$components.parameters.p" }],
        },
      ],
    })
    expect(
      kinds(doc)
        .filter(([path]) => path !== "")
        .filter(([, path]) => path.includes("/onFailure/")),
    ).toEqual([
      ["arazzo:FailureAction", "/workflows/0/steps/0/onFailure/0"],
      ["arazzo:ActionParameter", "/workflows/0/steps/0/onFailure/0/parameters/0"],
      ["arazzo:ReusableObject", "/workflows/0/steps/0/onFailure/0/parameters/1"],
    ])
  })

  it("types component inputs as named schemas and workflow inputs as schemas", () => {
    const doc = {
      ...document("1.1.0", {}, { inputs: { $ref: "#/components/inputs/in" } }),
      components: { inputs: { in: { type: "object", properties: { a: { type: "string" } } } } },
    }
    expect(kinds(doc).filter(([kind]) => kind === "arazzo:Schema" || kind === "arazzo:Reference")).toEqual([
      ["arazzo:Reference", "/workflows/0/inputs"],
      ["arazzo:Schema", "/components/inputs/in"],
      ["arazzo:Schema", "/components/inputs/in/properties/a"],
    ])
  })
})
