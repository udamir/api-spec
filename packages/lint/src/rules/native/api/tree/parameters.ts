// Parameters (C4b, Redocly's rules; natively Redocly's behaviour without its `x-webhooks` facet):
// `boolean-parameter-prefixes` (2.0: a boolean parameter; 3.x: the first schema level of a parameter),
// `array-parameter-serialization`, `spec-no-invalid-parameter-combinations` and `spec-querystring-parameters` (each
// object once). The checks are `../parameters.ts`'.

import { defineRule, getProp } from "../../../../core/index.ts"
import { arrayProblem, combinations, querystring, unprefixed } from "../parameters.ts"
import { oasVersion } from "../support.ts"
import type { NativeRuleImplementation } from "../types.ts"
import { nearest, rootOf } from "./nav.ts"
import { implementation, type Port } from "./port.ts"

const booleanPrefixes: Port = (request) => {
  const problem = unprefixed(request)
  return defineRule({
    id: "boolean-parameter-prefixes",
    severity: "warn",
    once: false,
    kinds: ["oas:Parameter", "oas:Schema"],
    visit: (node, ctx) => {
      if (getProp(node.value, "type") !== "boolean") return
      const oas2 = oasVersion(rootOf(node)) === "oas2"
      if ((node.kind === "oas:Parameter") !== oas2) return
      const parameter = oas2 ? node : nearest(node, "oas:Parameter", ["oas:Schema"])
      const message = parameter === undefined ? undefined : problem(parameter.value)
      if (parameter !== undefined && message !== undefined) ctx.report({ message, at: parameter.path, path: ["name"] })
    },
  })
}

const arraySerialization: Port = (request) => {
  const problem = arrayProblem(request)
  return defineRule({
    id: "array-parameter-serialization",
    severity: "warn",
    kinds: ["oas:Parameter"],
    visit: (node, ctx) => {
      const message = problem(node.value, rootOf(node))
      if (message !== undefined) ctx.report({ message })
    },
  })
}

const invalidCombinations: Port = (request) =>
  defineRule({
    id: "spec-no-invalid-parameter-combinations",
    severity: "warn",
    kinds: ["oas:Parameter", "oas:Header"],
    visit: combinations(request),
  })

const querystringParameters: Port = (request) => {
  const check = querystring(request)
  return defineRule({
    id: "spec-querystring-parameters",
    severity: "warn",
    kinds: ["oas:Parameter", "oas:PathItem"],
    visit: (node, ctx) =>
      check(node, rootOf(node), {
        report: (report) => ctx.report(report),
        at: (message, at) => ctx.report({ message, at }),
      }),
  })
}

export const PARAMETER_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "boolean-parameter-prefixes": implementation(
    "boolean-parameter-prefixes",
    "boolean-parameter-prefixes",
    booleanPrefixes,
    { defaults: { prefixes: ["is", "has"] } },
  ),
  "array-parameter-serialization": implementation(
    "array-parameter-serialization",
    "array-parameter-serialization",
    arraySerialization,
    // absent: every location
    { defaults: { in: null } },
  ),
  "spec-no-invalid-parameter-combinations": implementation(
    "spec-no-invalid-parameter-combinations",
    "spec-no-invalid-parameter-combinations",
    invalidCombinations,
  ),
  "spec-querystring-parameters": implementation(
    "spec-querystring-parameters",
    "spec-querystring-parameters",
    querystringParameters,
  ),
}
