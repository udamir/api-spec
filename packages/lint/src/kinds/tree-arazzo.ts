// Arazzo 1.0 and 1.1 kind trees, written from the object tables of the Arazzo Specification 1.0.1 and 1.1.0. The minor
// version is a parameter: 1.1 adds Selector Objects (output, parameter and replacement values), action parameters and
// Expression Type Objects at the selector and replacement type fields.
//
// Lists that hold "X Object | Reusable Object" (workflow and step parameters and actions, action parameters) pick the
// position of each item by its value: an object with a `reference` member is a Reusable Object (its one required field),
// any other item is the listed object. Workflow inputs and component inputs are JSON Schema 2020-12.

import { getProp, isObject, isPlainObject } from "./json.ts"
import { listOf, mapOf, rule, variant, type KindRule, type RuleSpec } from "./rules.ts"
import { leafRules, schemaRules } from "./tree-schema.ts"

const F = "arazzo"
const node = (name: string, spec: RuleSpec = {}): KindRule => rule(`arazzo:${name}`, F, spec)

/** True for a Reusable Object: an object whose `reference` member is present. */
const isReusable = (value: unknown): boolean => isObject(value) && getProp(value, "reference") !== undefined

/** A list item that is either `object` or a Reusable Object. */
const orReusable = (object: KindRule, reusable: KindRule): KindRule =>
  listOf(variant(object, { select: (value) => (isReusable(value) ? reusable : object), picks: [object, reusable] }))

/**
 * A value position that holds a Selector Object or something else (a constant, a runtime expression): `objects` is
 * true where every object is a Selector Object (outputs), false where an object is a Selector Object only when it has a
 * `selector` member (parameter and replacement values, which may also be constant objects).
 */
const selectorSite = (selector: KindRule, objects: boolean): KindRule =>
  variant(selector, {
    select: (value) =>
      isPlainObject(value) && (objects || getProp(value, "selector") !== undefined) ? selector : undefined,
    picks: [selector],
  })

/** A `type` member that is a string or an Expression Type Object. */
const typeSite = (expressionType: KindRule): KindRule =>
  variant(expressionType, {
    select: (value) => (isPlainObject(value) ? expressionType : undefined),
    picks: [expressionType],
  })

/** The objects steps, workflows and components share. */
interface Shared {
  readonly parameter: KindRule
  readonly successAction: KindRule
  readonly failureAction: KindRule
  readonly reusable: KindRule
  readonly criteria: KindRule
  readonly requestBody: KindRule
  readonly outputs: Readonly<Record<string, KindRule>>
}

const sharedRules = (v11: boolean): Shared => {
  const expressionType = node("ExpressionType")
  const criteria = listOf(node("Criterion", { children: { type: typeSite(expressionType) } }))
  const reusable = node("ReusableObject")
  const selector = node("Selector", { children: { type: typeSite(expressionType) } })
  const valueChildren = v11 ? { value: selectorSite(selector, false) } : {}
  const actionChildren = (): Record<string, KindRule> => ({
    criteria,
    ...(v11
      ? { parameters: orReusable(node("ActionParameter", { name: "member", children: valueChildren }), reusable) }
      : {}),
  })
  const replacement = node("Replacement", {
    children: v11 ? { ...valueChildren, targetSelectorType: typeSite(expressionType) } : {},
  })
  return {
    parameter: node("Parameter", { name: "member", children: valueChildren }),
    successAction: node("SuccessAction", { name: "member", children: actionChildren() }),
    failureAction: node("FailureAction", { name: "member", children: actionChildren() }),
    reusable,
    criteria,
    requestBody: node("RequestBody", { children: { replacements: listOf(replacement) } }),
    outputs: v11 ? { outputs: mapOf(selectorSite(selector, true)) } : {},
  }
}

/** The Arazzo 1.x tree of a minor version (1.0, 1.1; a later 1.x uses 1.1). */
export const arazzoTree = (minor: number): KindRule => {
  const schemas = schemaRules(F, "2020-12", leafRules(F))
  const { parameter, successAction, failureAction, reusable, criteria, requestBody, outputs } = sharedRules(minor >= 1)
  const step = node("Step", {
    name: "stepId",
    children: {
      parameters: orReusable(parameter, reusable),
      requestBody,
      successCriteria: criteria,
      onSuccess: orReusable(successAction, reusable),
      onFailure: orReusable(failureAction, reusable),
      ...outputs,
    },
  })
  const workflow = node("Workflow", {
    name: "workflowId",
    children: {
      inputs: schemas.schema,
      parameters: orReusable(parameter, reusable),
      steps: listOf(step),
      successActions: orReusable(successAction, reusable),
      failureActions: orReusable(failureAction, reusable),
      ...outputs,
    },
  })
  const components = node("Components", {
    children: {
      inputs: schemas.types,
      parameters: mapOf(parameter),
      successActions: mapOf(successAction),
      failureActions: mapOf(failureAction),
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
