// spectral-rulesets' `arazzoWorkflowOutputNamesValidation` and `arazzoStepOutputNamesValidation`: output names must
// match `^[a-zA-Z0-9.\-_]+$` and be unique, and output values must be valid runtime expressions.

import { isObjectLike, type FunctionResult, type JsonPath, type RuleFunction } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"
import type { LiteSchema } from "../schema-lite/types.ts"
import { list, member, show } from "./js.ts"
import { arazzoRuntimeExpressionValidation } from "./runtime-expression.ts"

const OUTPUT_NAME = /^[a-zA-Z0-9.\-_]+$/

const OUTPUTS: LiteSchema = { type: "object", additionalProperties: { type: "string" } }

interface Outputs {
  readonly spec: unknown
  readonly workflowIndex: number
  readonly path: JsonPath
  readonly scope: string
}

const checkOutputs = (outputs: unknown, at: Outputs): FunctionResult[] => {
  const results: FunctionResult[] = []
  if (!isObjectLike(outputs)) return results
  const seen = new Set<string>()
  Object.entries(outputs).forEach(([name, value]: [string, unknown], index) => {
    const path = [...at.path, "outputs", name, index]
    if (!OUTPUT_NAME.test(name))
      results.push({ message: `"${name}" does not match the required pattern "^[a-zA-Z0-9.\\-_]+$".`, path })
    /* v8 ignore next -- Object.entries never repeats a key; Spectral's check is kept as written */
    if (seen.has(name)) results.push({ message: `"${name}" must be unique within the ${at.scope} outputs.`, path })
    else seen.add(name)
    if (!arazzoRuntimeExpressionValidation(value, at.spec, at.workflowIndex))
      results.push({ message: `"${show(value)}" is not a valid runtime expression.`, path })
  })
  return results
}

export const arazzoWorkflowOutputNamesValidation: RuleFunction = defineFunction(
  {
    name: "arazzoWorkflowOutputNamesValidation",
    input: checked<unknown>({
      type: "object",
      properties: { workflows: { type: "array", items: { type: "object", properties: { outputs: OUTPUTS } } } },
    }),
    options: null,
  },
  (target) => {
    const workflows = member(target, "workflows")
    if (!Array.isArray(workflows)) return []
    return list(workflows).flatMap((workflow, workflowIndex) =>
      checkOutputs(member(workflow, "outputs"), {
        spec: target,
        workflowIndex,
        path: ["workflows", workflowIndex],
        scope: "workflow",
      }),
    )
  },
)

export const arazzoStepOutputNamesValidation: RuleFunction = defineFunction(
  {
    name: "arazzoStepOutputNamesValidation",
    input: checked<unknown>({
      type: "object",
      properties: {
        workflows: {
          type: "array",
          items: {
            type: "object",
            properties: { steps: { type: "array", items: { type: "object", properties: { outputs: OUTPUTS } } } },
          },
        },
      },
    }),
    options: null,
  },
  (target) => {
    const workflows = member(target, "workflows")
    if (!Array.isArray(workflows)) return []
    return list(workflows).flatMap((workflow, workflowIndex) =>
      list(member(workflow, "steps")).flatMap((step, stepIndex) =>
        checkOutputs(member(step, "outputs"), {
          spec: target,
          workflowIndex,
          path: ["workflows", workflowIndex, "steps", stepIndex],
          scope: "step",
        }),
      ),
    )
  },
)
