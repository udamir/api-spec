import { describe, expect, it } from "vite-plus/test"
import { RULES } from "../../../src/native/arazzo/index.ts"
import { checkSpecs } from "../../../src/native/index.ts"
import { flow, lines } from "./support.ts"

describe("the Arazzo rules", () => {
  it("are complete and pass the catalog's checks", () => {
    expect(RULES.map((spec) => spec.id)).toEqual([
      "action-target-declared",
      "component-used",
      "criterion-valid",
      "depends-on-declared",
      "document-structure",
      "info-description",
      "output-name-valid",
      "parameter-in-required",
      "runtime-expression-valid",
      "source-description-name-unique",
      "source-description-name-valid",
      "step-id-unique",
      "step-operation-resolvable",
      "step-target-exactly-one",
      "workflow-id-unique",
    ])
    expect(checkSpecs(RULES)).toEqual([])
    expect(RULES.every((spec) => spec.families.join() === "arazzo" && spec.recommended)).toBe(true)
  })

  it("skip arrays written where an object belongs", async () => {
    const text = flow([[1], { stepId: "s", operationId: "o", successCriteria: [[1]], onSuccess: [[1]] }], {}, "1.1.0")
    for (const spec of RULES)
      expect(await lines(spec, text)).toEqual(
        spec.id === "document-structure"
          ? [
              'workflows.0.steps.0 Item of "steps" is an array, not an object',
              'workflows.0.steps.1.onSuccess.0 Item of "onSuccess" is an array, not an object',
              'workflows.0.steps.1.successCriteria.0 Item of "successCriteria" is an array, not an object',
            ]
          : [],
      )
  })
})
