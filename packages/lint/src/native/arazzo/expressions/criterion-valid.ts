// `criterion-valid`: the condition of a Criterion Object has the syntax of its type (Arazzo Specification, "Criterion
// Object", "Criterion Expression Type Object", "Expression Type Object"). A criterion with a `type` has a `context`;
// its type is one of `simple`, `regex`, `jsonpath` and `xpath` (an Expression Type Object names `jsonpath` or
// `xpath`); a simple condition combines literals, operators and runtime expressions; a regex condition is a regular
// expression; a JSONPath condition is an RFC 9535 query when no other version is named. Runtime expressions embedded
// in regex, JSONPath and XPath conditions (`{$...}`) stand for a value while the condition is checked. XPath
// conditions and JSONPath conditions of the draft-goessner version are not parsed: no parser of those languages is a
// dependency of the linter.

import parseJsonPath from "jsonpath-rfc9535/parser"
import { isPlainObject, type JsonObject, type NodeView, type RuleContext } from "../../../core/index.ts"
import { defineNativeRule } from "../../catalog/define.ts"
import { quote, quoteList } from "../../catalog/messages.ts"
import { minorOf, objectOf, rootOf } from "../support.ts"
import { simpleConditionProblem } from "./simple-condition.ts"

type Ctx = RuleContext<undefined>

const CONDITION_TYPES = ["simple", "regex", "jsonpath", "xpath"]

/** Embedded runtime expressions replaced by a value of the condition's language. */
const substituted = (condition: string, value: string): string => condition.replaceAll(/\{\$[^{}]*\}/gu, value)

const isRegex = (pattern: string): boolean => {
  try {
    // compiling is the check: it throws on a pattern that is not one
    return RegExp(pattern) instanceof RegExp
  } catch {
    return false
  }
}

const isJsonPath = (query: string): boolean => {
  try {
    parseJsonPath(query)
    return true
  } catch {
    return false
  }
}

/** Why a condition is not one of its type; undefined when it is one, or when its language is not checked. */
const conditionProblem = (type: string, version: unknown, condition: string, minor: 0 | 1): string | undefined => {
  if (condition.trim() === "") return 'has an empty "condition"'
  switch (type) {
    case "simple":
      return simpleConditionProblem(condition, minor)
    case "regex":
      return isRegex(substituted(condition, "x")) ? undefined : `has the invalid regular expression ${quote(condition)}`
    case "jsonpath":
      return version === undefined || version === "rfc9535"
        ? isJsonPath(substituted(condition, "0"))
          ? undefined
          : `has the invalid JSONPath query ${quote(condition)}`
        : undefined
    default:
      return undefined
  }
}

/** A criterion's condition type, and its Expression Type Object when it has one. */
const typeOf = (value: JsonObject): { type: unknown; expressionType: JsonObject | undefined } => {
  const written = value["type"]
  if (isPlainObject(written)) return { type: written["type"], expressionType: written }
  return { type: written ?? "simple", expressionType: undefined }
}

const visit = (node: NodeView, ctx: Ctx): void => {
  const value = objectOf(node)
  const { type, expressionType } = typeOf(value)
  if (typeof type !== "string") return
  const subject = `Criterion of type ${quote(type)}`
  if (!CONDITION_TYPES.includes(type)) {
    // a string outside the allowed types is a structure problem; an Expression Type Object may name `jsonpointer`,
    // which selects but does not evaluate to pass or fail
    if (expressionType !== undefined)
      ctx.report({
        path: ["type", "type"],
        message: `${subject} is not a condition type; allowed: ${quoteList(["jsonpath", "xpath"])}`,
      })
    return
  }
  if (value["type"] !== undefined && value["context"] === undefined)
    ctx.report({ message: `${subject} has no ${quote("context")}` })
  const condition = value["condition"]
  if (typeof condition !== "string") return
  const problem = conditionProblem(type, expressionType?.["version"], condition, minorOf(rootOf(node)))
  if (problem !== undefined) ctx.report({ path: ["condition"], message: `${subject} ${problem}` })
}

export const criterionValid = defineNativeRule({
  id: "criterion-valid",
  category: "spec",
  families: ["arazzo"],
  recommended: true,
  summary: "Criteria have conditions in the syntax of their type",
  rule: { kinds: ["arazzo:Criterion"], visit },
  examples: [
    {
      kind: "invalid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps:\n      - stepId: find\n        operationId: findPet\n        successCriteria: [{ context: $response.body, condition: '$.pets[', type: jsonpath }]\n",
      messages: ['Criterion of type "jsonpath" has the invalid JSONPath query "$.pets["'],
    },
    {
      kind: "valid",
      document:
        "arazzo: 1.0.1\ninfo: { title: Pets, version: '1' }\nsourceDescriptions: [{ name: api, url: api.yaml }]\nworkflows:\n  - workflowId: buy\n    steps:\n      - stepId: find\n        operationId: findPet\n        successCriteria:\n          - condition: $statusCode == 200 && $response.body.status != 'sold'\n          - { context: $response.body, condition: '$[?count(@.pets) > 0]', type: jsonpath }\n          - { context: $statusCode, condition: '^2\\d{2}$', type: regex }\n",
    },
  ],
})
