// spectral-rulesets' `arazzoStepParametersValidation`: the combined parameters of every step with parameters must
// have unique names (and `in`), resolvable references, `in` on all or none of them (none for a workflow step, all for
// an operation step), and valid runtime expressions as values.

import type { FunctionResult, JsonPath, RuleFunction } from "../../../core/index.ts"
import { getAllParameters, type Entry } from "./combine.ts"
import { has, list, member, show, text, truthy } from "./js.ts"
import { arazzoRuntimeExpressionValidation } from "./runtime-expression.ts"

const INVALID = "masked-invalid-reusable-parameter-reference-"
const UNRESOLVED = "masked-unresolved-parameter-reference-"
const DUPLICATE = "masked-duplicate-"

const VALUE_PATTERNS = [
  /^\$inputs\./,
  /^\$steps\.[A-Za-z0-9_-]+\./,
  /^\$workflows\.[A-Za-z0-9_-]+\.steps\.[A-Za-z0-9_-]+\./,
]

const nameMessages = (name: string, original: string): string[] => [
  ...(name.startsWith(INVALID) ? [`Invalid runtime expression for reusable parameter reference: "${original}".`] : []),
  ...(name.startsWith(UNRESOLVED) ? [`Unresolved reusable parameter reference: "${original}".`] : []),
  ...(name.startsWith(DUPLICATE)
    ? [`Duplicate parameter: "${original}" must be unique within the combined parameters.`]
    : []),
]

const checkNames = (parameters: readonly Entry[], path: JsonPath, results: FunctionResult[]): void => {
  const seen = new Set<string>()
  parameters.forEach((parameter, index) => {
    const name = text(member(parameter, "name"))
    const original = name.replace(INVALID, "").replace(UNRESOLVED, "").replace(DUPLICATE, "")
    const at = [...path, "parameters", index]
    if (seen.has(original))
      results.push({ message: `"${original}" must be unique within the combined parameters.`, path: at })
    else seen.add(original)
    for (const message of nameMessages(name, original)) results.push({ message, path: at })
  })
}

const hasLocation = (parameter: Entry): boolean => has("in", parameter) && member(parameter, "in") !== undefined

const checkLocations = (step: unknown, parameters: readonly Entry[], path: JsonPath, results: FunctionResult[]) => {
  const withIn = parameters.some(hasLocation)
  const withoutIn = parameters.some((parameter) => !hasLocation(parameter))
  const at = [...path, "parameters"]
  if (withIn && withoutIn) results.push({ message: `Parameters must not mix "in" field presence.`, path: at })
  if (member(step, "workflowId") != null && withIn)
    results.push({ message: `Step with "workflowId" must not have parameters with an "in" field.`, path: at })
  if ((member(step, "operationId") != null || member(step, "operationPath") != null) && withoutIn)
    results.push({
      message: `Step with "operationId" or "operationPath" must have parameters with an "in" field.`,
      path: at,
    })
}

interface Values {
  readonly spec: unknown
  readonly workflowIndex: number
  readonly path: JsonPath
  readonly results: FunctionResult[]
}

const checkValues = (parameters: readonly Entry[], at: Values): void => {
  parameters.forEach((parameter, index) => {
    const value = member(parameter, "value")
    if (typeof value !== "string" || !value.startsWith("$")) return
    if (
      !VALUE_PATTERNS.some((pattern) => pattern.test(value)) ||
      !arazzoRuntimeExpressionValidation(value, at.spec, at.workflowIndex)
    )
      at.results.push({
        message: `Invalid runtime expression: "${show(value)}" for parameter.`,
        path: [...at.path, "parameters", index],
      })
  })
}

const checkStep =
  (spec: unknown, workflow: unknown, workflowIndex: number) =>
  (step: unknown, stepIndex: number): FunctionResult[] => {
    const results: FunctionResult[] = []
    if (!truthy(member(step, "parameters"))) return results
    const path = ["workflows", workflowIndex, "steps", stepIndex]
    const parameters = getAllParameters(step, workflow, spec)
    checkNames(parameters, path, results)
    checkLocations(step, parameters, path, results)
    checkValues(parameters, { spec, workflowIndex, path, results })
    return results
  }

export const arazzoStepParametersValidation: RuleFunction = function arazzoStepParametersValidation(target) {
  const workflows = member(target, "workflows")
  if (!Array.isArray(workflows)) return []
  return list(workflows).flatMap((workflow, workflowIndex) =>
    list(member(workflow, "steps")).flatMap(checkStep(target, workflow, workflowIndex)),
  )
}
