// `runtime-expression-valid`: every runtime expression of the description follows the grammar of its version
// ("Runtime Expressions"). Where the specification types a field `{expression}` (a Reusable Object's `reference`, a
// criterion's or selector's `context`, output values), the value is an expression, or one expression embedded in `{}`.
// Where a field takes a constant or an expression (parameter, replacement and Reusable Object values, request
// payloads), a string that starts with an expression prefix is one, and `{$...}` spans of other strings are embedded
// ones. Step and action `operationId` and `workflowId` values that start with `$` name a source description by
// expression; `operationPath`, `channelPath` and the conditions of regex, JSONPath and XPath criteria embed them.

import { isPlainObject, type JsonPath, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote } from "../../catalog/messages.ts"
import { minorOf, objectOf, rootOf } from "../support.ts"
import { embeddedExpressions, expressionProblem, rootOf as expressionRoot } from "./runtime-expression.ts"

type Minor = 0 | 1

/** The rule context and the description's minor version. */
interface Check {
  readonly ctx: RuleContext<undefined>
  readonly minor: Minor
}

/** How a field holds expressions. */
type Mode = "expression" | "reference" | "value" | "embedded"

const report = ({ ctx }: Check, path: JsonPath, expression: string, reason: string): void =>
  ctx.report({ path, message: `${quote(expression)} is not a valid runtime expression: ${reason}` })

const checkWhole = (check: Check, path: JsonPath, text: string): void => {
  const reason = expressionProblem(text, check.minor)
  if (reason !== undefined) report(check, path, text, reason)
}

const checkEmbedded = (check: Check, path: JsonPath, text: string): void => {
  for (const span of embeddedExpressions(text))
    if (span.expression === undefined) report(check, path, span.text, 'no "}" closes it')
    else checkWhole(check, path, span.expression)
}

/** One string of a field, by the field's mode. */
const checkString = (check: Check, path: JsonPath, text: string, mode: Mode): void => {
  switch (mode) {
    case "expression": {
      const wrapped = text.startsWith("{") && text.endsWith("}") && text.length > 1
      checkWhole(check, path, wrapped ? text.slice(1, -1) : text)
      return
    }
    case "reference":
      if (text.startsWith("$")) checkWhole(check, path, text)
      return
    case "value":
      if (expressionRoot(text, check.minor) !== undefined) checkWhole(check, path, text)
      else checkEmbedded(check, path, text)
      return
    case "embedded":
      checkEmbedded(check, path, text)
  }
}

/** Every string of a value (deep for constants: payloads and parameter values may be objects and arrays). */
const checkValue = (check: Check, path: JsonPath, value: unknown, mode: Mode): void => {
  const stack: [JsonPath, unknown][] = [[path, value]]
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const [at, item] = next
    if (typeof item === "string") checkString(check, at, item, mode)
    else if (Array.isArray(item)) for (let i = item.length - 1; i >= 0; i--) stack.push([[...at, i], item[i]])
    else if (isPlainObject(item))
      for (const key of Object.keys(item).toReversed()) stack.push([[...at, key], item[key]])
  }
}

/** The fields of each kind that hold expressions, and how. */
type Sites = readonly (readonly [string, Mode])[]

const SITES: Readonly<Record<string, Sites>> = {
  "arazzo:ReusableObject": [
    ["reference", "expression"],
    ["value", "value"],
  ],
  "arazzo:Criterion": [["context", "expression"]],
  "arazzo:Selector": [["context", "expression"]],
  "arazzo:Parameter": [["value", "value"]],
  "arazzo:ActionParameter": [["value", "value"]],
  "arazzo:Replacement": [["value", "value"]],
  "arazzo:RequestBody": [["payload", "value"]],
  "arazzo:Workflow": [["dependsOn", "reference"]],
  "arazzo:Step": [
    ["operationId", "reference"],
    ["workflowId", "reference"],
    ["operationPath", "embedded"],
    ["channelPath", "embedded"],
  ],
  "arazzo:SuccessAction": [["workflowId", "reference"]],
  "arazzo:FailureAction": [["workflowId", "reference"]],
}

/** A criterion whose condition is a regex, JSONPath or XPath expression (the forms that embed expressions). */
const embedsInCondition = (criterion: Readonly<Record<string, unknown>>): boolean => {
  const type = isPlainObject(criterion["type"]) ? criterion["type"]["type"] : criterion["type"]
  return type !== undefined && type !== "simple"
}

/** True for a member that is a Selector Object, whose context is checked at its own node (1.1). */
const isSelector = (member: unknown, minor: Minor): boolean =>
  minor === 1 && isPlainObject(member) && member["selector"] !== undefined

const checkOutputs = (check: Check, outputs: unknown): void => {
  if (isPlainObject(outputs))
    for (const [name, output] of Object.entries(outputs))
      if (typeof output === "string") checkString(check, ["outputs", name], output, "expression")
}

const visit = (node: NodeView, ctx: RuleContext<undefined>): void => {
  const value = objectOf(node)
  const check: Check = { ctx, minor: minorOf(rootOf(node)) }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the rule visits only the kinds of SITES
  for (const [field, mode] of SITES[node.kind] as Sites)
    if (mode !== "value" || !isSelector(value[field], check.minor)) checkValue(check, [field], value[field], mode)
  checkOutputs(check, value["outputs"])
  const condition = value["condition"]
  if (node.kind === "arazzo:Criterion" && typeof condition === "string" && embedsInCondition(value))
    checkEmbedded(check, ["condition"], condition)
}

export const runtimeExpressionValid = defineNativeRule({
  id: "runtime-expression-valid",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Runtime expressions follow the grammar of the specification",
  rule: {
    kinds: Object.keys(SITES),
    visit,
  },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps:\n      - stepId: find\n        operationId: findPet\n        outputs: { id: $response.cookie.id }\n",
      messages: [
        '"$response.cookie.id" is not a valid runtime expression: expected "header.", "query.", "path." or "body" after "$response."',
      ],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.1.0\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps:\n      - stepId: find\n        operationId: $sourceDescriptions.api.findPet\n        parameters: [{ name: Authorization, in: header, value: 'Bearer {$inputs.token}' }]\n        outputs: { id: '$response.body#/id' }\n",
    },
  ],
})
