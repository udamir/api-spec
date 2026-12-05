// `operation-4xx-response` (productized from the design 13 PoC): every operation below `paths` (and its callbacks) has
// a `4XX` response; webhooks with `validateWebhooks`; `excludedMethods` skips operations by method. Redocly's behaviour
// under both profiles (chapter 15: `behaviour: redocly`); the native profile does not lint OpenAPI 3.0 `x-webhooks`
// (Redocly's vendor facet, D-64). Redocly 2.87.0 `rules/common/operation-4xx-response.ts` (MIT, see NOTICE).

import { getProp, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { implementation, isRedocly, keysOf, option, stringsOption } from "./support.ts"
import type { NativeRuleRequest, RuleBody } from "./types.ts"
import { nearest, underPaths, underWebhooks } from "./tree/nav.ts"

export const REDOCLY = "Operation must have at least one `4XX` response."
export const NATIVE = "Operation has no 4XX response"
export const CODE = /^4[0-9Xx]{2}$/

/** Redocly's `Paths > Operation` (callbacks included) and, with `validateWebhooks`, `WebhooksMap > Operation`. */
const inScope = (node: ModelNode, request: NativeRuleRequest): boolean =>
  underPaths(node) || (underWebhooks(node) && option(request, "validateWebhooks") === true)

/** The method of the operation a node belongs to is in `excludedMethods`. */
const excluded = (operation: ModelNode, request: NativeRuleRequest): boolean => {
  const methods = (stringsOption(request, "excludedMethods") ?? []).map((method) => method.toLowerCase())
  return methods.includes(String(operation.path.at(-1)).toLowerCase())
}

const check = (node: ModelNode, context: NativeRuleContext, request: NativeRuleRequest): void => {
  const operation = node.kind === "oas:Operation" ? node : nearest(node, "oas:Operation")
  if (operation === undefined || !inScope(operation, request) || excluded(operation, request)) return
  const message = isRedocly(request) ? REDOCLY : NATIVE
  if (node.kind === "oas:Operation") {
    // Redocly walks `responses: null` as a Responses object without codes; the model makes no node of it
    if (getProp(node.value, "responses") === null) context.report({ message, path: ["responses"], onKey: true })
    return
  }
  if (!keysOf(node.value).some((code) => CODE.test(code))) context.report({ message, onKey: true })
}

const body = (request: NativeRuleRequest): RuleBody => ({
  on: ["oas:Responses", "oas:Operation"],
  check: (node, context) => check(node, context, request),
})

export const RESPONSE_4XX_RULES = {
  "operation-4xx-response": implementation("operation-4xx-response", "operation-4xx-response", body, {
    validateWebhooks: false,
    excludedMethods: [],
  }),
}
