// Arazzo 1.0 and 1.1 kind trees. Positions follow the Arazzo Specification's objects as Redocly CLI 2.87.0 types them
// (`types/arazzo.ts`, `types/arazzo1_1.ts`, MIT): a parameter list item with a truthy `reference` is a Reusable Object,
// an action list item without a truthy `type` and `name` too; workflow and component inputs are JSON Schema 2020-12;
// 1.1 Selector Objects are output values, parameter values and replacement values of that shape.

import { getProp, isPlainObject } from "./json.ts"
import { listOf, mapOf, rule, variant, type KindRule, type RuleSpec } from "./rules.ts"
import { leafRules, schemaRules } from "./tree-schema.ts"

const F = "arazzo"
const node = (name: string, spec: RuleSpec = {}): KindRule => rule(`arazzo:${name}`, F, spec)

/** JavaScript truthiness, as Redocly's `value?.reference` tests it. */
const truthy = (value: unknown): boolean => Boolean(value)

/** A parameter list item: a Reusable Object when `reference` is truthy. */
const byReference = (reusable: KindRule, item: KindRule): KindRule =>
  variant(item, { select: (value) => (truthy(getProp(value, "reference")) ? reusable : item), picks: [reusable, item] })

/** An action list item: the action when it has a truthy `type` and `name`, else a Reusable Object. */
const byAction = (reusable: KindRule, action: KindRule): KindRule =>
  variant(action, {
    select: (value) => (truthy(getProp(value, "type")) && truthy(getProp(value, "name")) ? action : reusable),
    picks: [action, reusable],
  })

/** A Selector Object at a position whose value `accepts` tells it apart from a constant or an expression. */
const selectorWhen = (selector: KindRule, accepts: (value: unknown) => boolean): KindRule =>
  variant(selector, { select: (value) => (accepts(value) ? selector : undefined), picks: [selector] })

const hasAll =
  (...members: string[]) =>
  (value: unknown): boolean =>
    isPlainObject(value) && members.every((member) => member in value)

interface Parts {
  readonly reusable: KindRule
  readonly parameter: KindRule
  readonly parameters: KindRule
  readonly actionParameters: KindRule
  /** 1.1: output values that are objects are Selector Objects. */
  readonly outputs: Readonly<Record<string, KindRule>>
  readonly replacement: KindRule
}

const parts = (v1_1: boolean): Parts => {
  const reusable = node("ReusableObject")
  const selector = node("Selector")
  const value: Record<string, KindRule> = v1_1
    ? { value: selectorWhen(selector, hasAll("context", "selector", "type")) }
    : {}
  const parameter = node("Parameter", { name: "member", children: value })
  const parameters = listOf(byReference(reusable, parameter))
  const actionParameter = node("ActionParameter", { name: "member", children: value })
  const replacementValue = selectorWhen(selector, hasAll("selector"))
  return {
    reusable,
    parameter,
    parameters,
    actionParameters: listOf(byReference(reusable, actionParameter)),
    outputs: v1_1 ? { outputs: mapOf(selectorWhen(selector, isPlainObject)) } : {},
    replacement: node("Replacement", { children: v1_1 ? { value: replacementValue } : {} }),
  }
}

/** The Arazzo tree of a minor version (1.0, 1.1; a later 1.x minor uses 1.1). */
export const arazzoTree = (minor: 0 | 1): KindRule => {
  const schemas = schemaRules(F, "2020-12", leafRules(F))
  const p = parts(minor === 1)
  const criteria = listOf(node("Criterion"))
  const actionChildren = minor === 1 ? { criteria, parameters: p.actionParameters } : { criteria }
  const success = node("SuccessAction", { name: "member", children: actionChildren })
  const failure = node("FailureAction", { name: "member", children: actionChildren })
  const successList = listOf(byAction(p.reusable, success))
  const failureList = listOf(byAction(p.reusable, failure))
  const step = node("Step", {
    name: "stepId",
    children: {
      parameters: p.parameters,
      successCriteria: criteria,
      onSuccess: successList,
      onFailure: failureList,
      requestBody: node("RequestBody", { children: { replacements: listOf(p.replacement) } }),
      ...p.outputs,
    },
  })
  const workflow = node("Workflow", {
    name: "workflowId",
    children: {
      inputs: schemas.schema,
      parameters: p.parameters,
      steps: listOf(step),
      successActions: successList,
      failureActions: failureList,
      ...p.outputs,
    },
  })
  const components = node("Components", {
    children: {
      inputs: schemas.types,
      parameters: mapOf(p.parameter),
      successActions: mapOf(success),
      failureActions: mapOf(failure),
    },
  })
  return node("Document", {
    labels: ["Api"],
    name: "infoTitle",
    children: {
      info: node("Info"),
      sourceDescriptions: listOf(node("SourceDescription", { name: "member" })),
      workflows: listOf(workflow),
      components,
    },
  })
}
