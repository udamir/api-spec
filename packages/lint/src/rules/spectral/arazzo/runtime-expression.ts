// spectral-rulesets' `arazzoRuntimeExpressionValidation`: a runtime expression must start with a known prefix;
// `$steps.`, `$workflows.`, `$inputs.` and `$components.{parameters,successActions,failureActions}.` expressions must
// name something the document has (steps of the current workflow or of any workflow, a workflow, an input of the
// current workflow, a reusable component). Member reads, `in` tests and method calls follow Spectral's code, so the
// function throws where Spectral's throws.

import { itemAt } from "../../../core/index.ts"
import { has, list, member, optional, text, truthy } from "./js.ts"

const PREFIXES = [
  "$url",
  "$method",
  "$statusCode",
  "$request.",
  "$response.",
  "$message.",
  "$inputs.",
  "$outputs.",
  "$steps.",
  "$workflows.",
  "$sourceDescriptions.",
  "$components.inputs.",
  "$components.parameters.",
  "$components.successActions.",
  "$components.failureActions.",
]

const STEPS = /^\$steps\.([A-Za-z0-9_\\-]+)\.(.*)$/
const WORKFLOWS = /^\$workflows\.([A-Za-z0-9_\\-]+)\.(.*)$/
const INPUTS = /^\$inputs\.([A-Za-z0-9_\\-]+)$/
const PARAMETERS = /^\$components\.parameters\.([A-Za-z0-9_\\-]+)$/
const SUCCESS_ACTIONS = /^\$components\.successActions\.([A-Za-z0-9_\\-]+)$/
const FAILURE_ACTIONS = /^\$components\.failureActions\.([A-Za-z0-9_\\-]+)$/

/** The document's `workflows` when it is a non-empty array (Spectral's guard), else undefined; `spec` is truthy. */
const workflowsOf = (spec: unknown): readonly unknown[] | undefined => {
  const workflows = member(spec, "workflows")
  return Array.isArray(workflows) && workflows.length > 0 ? list(workflows) : undefined
}

/** `workflows[index].steps ?? []`, or every workflow's steps flattened (`flatMap`) without a current workflow. */
const stepsToSearch = (workflows: readonly unknown[], index: number | undefined): unknown => {
  const current = index !== undefined && index >= 0 ? workflows[index] : undefined
  if (current !== null && current !== undefined) return member(current, "steps") ?? []
  return workflows.flatMap((workflow) => member(workflow, "steps") ?? [])
}

const validateSteps = (expression: string, spec: unknown, index: number | undefined): boolean => {
  const match = STEPS.exec(expression)
  const workflows = workflowsOf(spec)
  if (match === null || workflows === undefined) return false
  const steps = stepsToSearch(workflows, index)
  if (steps === null || steps === undefined || member(steps, "length") === 0) return false
  return truthy(list(steps).find((step) => member(step, "stepId") === match[1]))
}

const validateWorkflows = (expression: string, spec: unknown): boolean => {
  const match = WORKFLOWS.exec(expression)
  const workflows = workflowsOf(spec)
  if (match === null || workflows === undefined) return false
  const index = workflows.findIndex((workflow) => member(workflow, "workflowId") === match[1])
  if (index === -1) return false
  const rest = itemAt(match, 2)
  return rest.startsWith("steps.") ? validateSteps(`$steps.${rest.slice(6)}`, spec, index) : true
}

const isNonNullObject = (value: unknown): value is object => value !== null && typeof value === "object"

/** The schema an input `$ref` points at (`#/a/b` read member by member), or undefined when a step fails. */
const followRef = (spec: unknown, ref: unknown): { readonly found: unknown } | undefined => {
  let target = spec
  for (const part of text(ref).replace(/^#\//, "").split("/")) {
    if (!isNonNullObject(target) || !has(part, target)) return undefined
    target = member(target, part)
  }
  return { found: target }
}

const inProperties = (schema: unknown, name: string): boolean => {
  const properties = optional(schema, "properties")
  return truthy(properties) ? has(name, properties) : false
}

const validateInputs = (expression: string, spec: unknown, index: number | undefined): boolean => {
  const match = INPUTS.exec(expression)
  const workflows = workflowsOf(spec)
  if (match === null || workflows === undefined || index === undefined) return false
  const name = itemAt(match, 1)
  const inputs = member(workflows[index], "inputs")
  if (!truthy(inputs)) return false
  if (has("properties", inputs)) return inProperties(inputs, name)
  if (!has("$ref", inputs)) return false
  const target = followRef(spec, member(inputs, "$ref"))
  return target === undefined ? false : inProperties(target.found, name)
}

/** `$components.<kind>.<name>`: the document's `components[kind]` has `name` (inherited members included). */
const validateComponent = (pattern: RegExp, kind: string) => (expression: string, spec: unknown) => {
  const match = pattern.exec(expression)
  if (match === null) return false
  const components = optional(member(spec, "components"), kind)
  return truthy(components) && has(itemAt(match, 1), components)
}

const CHECKS: readonly (readonly [
  string,
  (expression: string, spec: unknown, index: number | undefined) => boolean,
])[] = [
  ["$steps.", validateSteps],
  ["$workflows.", validateWorkflows],
  ["$inputs.", validateInputs],
  ["$components.failureActions.", validateComponent(FAILURE_ACTIONS, "failureActions")],
  ["$components.successActions.", validateComponent(SUCCESS_ACTIONS, "successActions")],
  ["$components.parameters.", validateComponent(PARAMETERS, "parameters")],
]

/** spectral-rulesets' `arazzoRuntimeExpressionValidation(expression, arazzoSpec?, currentWorkflowIndex?)`. */
export const arazzoRuntimeExpressionValidation = (expression: unknown, spec?: unknown, index?: number): boolean => {
  if (!truthy(expression) && !truthy(spec)) return false
  const value = text(expression)
  if (!PREFIXES.some((prefix) => value.startsWith(prefix))) return false
  if (!truthy(spec)) return true
  const check = CHECKS.find(([prefix]) => value.startsWith(prefix))
  return check === undefined ? true : check[1](value, spec, index)
}
