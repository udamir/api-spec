// spectral-rulesets' Arazzo functions on workflow and step identities: unique `workflowId`s, unique `stepId`s within
// a workflow, and `dependsOn` entries that name local workflows or Arazzo source descriptions.

import { itemAt, type FunctionResult, type JsonPath, type RuleFunction } from "../../../core/index.ts"
import { isPlainObject } from "../../../core/index.ts"
import { checked, defineFunction } from "../define/define.ts"
import { has, list, member, optional, show } from "./js.ts"
import { arazzoRuntimeExpressionValidation } from "./runtime-expression.ts"

interface WorkflowAt {
  readonly path: JsonPath
  readonly workflow: Readonly<Record<string, unknown>>
}

/** spectral-rulesets' `getAllWorkflows`: the plain-object workflows of `spec?.workflows` with their paths. */
export const getAllWorkflows = (spec: unknown): WorkflowAt[] => {
  const workflows = optional(spec, "workflows")
  if (!Array.isArray(workflows)) return []
  return list(workflows).flatMap((workflow, index) =>
    isPlainObject(workflow) ? [{ path: ["workflows", index], workflow }] : [],
  )
}

export const arazzoWorkflowIdUniqueness: RuleFunction = function arazzoWorkflowIdUniqueness(target) {
  const results: FunctionResult[] = []
  const seen = new Set<unknown>()
  for (const { path, workflow } of getAllWorkflows(target)) {
    const id = workflow["workflowId"]
    if (seen.has(id))
      results.push({
        message: `"workflowId" must be unique across all workflows. "${show(id)}" is duplicated.`,
        path: [...path, "workflowId"],
      })
    else seen.add(id)
  }
  return results
}

export const arazzoStepIdUniqueness: RuleFunction = defineFunction(
  {
    name: "arazzoStepIdUniqueness",
    input: checked<{ readonly steps?: readonly { readonly stepId?: string }[] }>({
      type: "object",
      properties: { steps: { type: "array", items: { type: "object", properties: { stepId: { type: "string" } } } } },
    }),
    options: null,
  },
  (target) => {
    const results: FunctionResult[] = []
    const seen = new Set<string>()
    if (target.steps === undefined) return results
    target.steps.forEach(({ stepId }, index) => {
      if (stepId == null)
        results.push({
          message: `Step at index ${index} is missing a "stepId". Each step should have a unique "stepId".`,
          path: ["steps", index],
        })
      else if (seen.has(stepId))
        results.push({ message: `"stepId" must be unique within the workflow.`, path: ["steps", index, "stepId"] })
      else seen.add(stepId)
    })
    return results
  },
)

interface Context {
  readonly spec: unknown
  readonly sources: ReadonlyMap<unknown, unknown>
  readonly local: ReadonlySet<string>
}

/** The message for a `dependsOn` entry that is not a duplicate (after the runtime-expression check). */
const referenceMessage = (dependency: string, workflow: WorkflowAt, context: Context): string | undefined => {
  if (!dependency.startsWith("$sourceDescriptions."))
    return context.local.has(dependency)
      ? undefined
      : `WorkflowId "${dependency}" not found in local Arazzo workflows "${show(workflow.workflow["workflowId"])}".`
  const parts = dependency.split(".")
  const source = itemAt(parts, 1)
  const workflowId = parts[2]
  const type = context.sources.get(source)
  if (type == null) return `Source description "${source}" not found for workflowId "${dependency}".`
  if (type !== "arazzo") return `Source description "${source}" must have a type of "arazzo".`
  return workflowId === undefined ? `WorkflowId part is missing in the expression "${dependency}".` : undefined
}

const checkDependencies = (at: WorkflowAt, context: Context): FunctionResult[] => {
  const results: FunctionResult[] = []
  const dependsOn = at.workflow["dependsOn"]
  if (!Array.isArray(dependsOn)) return results
  const seen = new Set<string>()
  list(dependsOn).forEach((dependency, index) => {
    if (typeof dependency !== "string") return
    const path = [...at.path, "dependsOn", index]
    if (seen.has(dependency)) {
      const name = show(at.workflow["workflowId"])
      results.push({ message: `Duplicate workflowId "${dependency}" in dependsOn for workflow "${name}".`, path })
      return
    }
    seen.add(dependency)
    if (dependency.startsWith("$") && !arazzoRuntimeExpressionValidation(dependency, context.spec))
      results.push({ message: `Runtime expression "${dependency}" is invalid.`, path })
    const message = referenceMessage(dependency, at, context)
    if (message !== undefined) results.push({ message, path })
  })
  return results
}

export const arazzoWorkflowDependsOnValidation: RuleFunction = function arazzoWorkflowDependsOnValidation(target) {
  const sources = new Map(
    list(member(target, "sourceDescriptions") ?? []).map((source) => [member(source, "name"), member(source, "type")]),
  )
  const workflows = getAllWorkflows({ workflows: member(target, "workflows") ?? [] })
  const local = new Set<string>()
  for (const { workflow } of workflows) {
    const id = workflow["workflowId"]
    if (has("workflowId", workflow) && typeof id === "string") local.add(id)
  }
  return workflows.flatMap((at) => checkDependencies(at, { spec: target, sources, local }))
}
