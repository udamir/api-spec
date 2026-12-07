// Responses (C4b, Redocly-only rules; natively Redocly's behaviour without its `x-webhooks` facet):
// `operation-4xx-problem-details-rfc7807` (each response once, by the status code at its referencing site),
// `response-contains-header` and `response-contains-property` (the responses of each operation, reported at absolute
// paths). The checks are `../responses.ts`'.

import { defineRule } from "../../../../core/index.ts"
import { missingHeaders, missingProperties, problemResponse } from "../responses.ts"
import type { NativeRuleImplementation } from "../types.ts"
import { rootOf, siteKey } from "./nav.ts"
import { implementation, type Port } from "./port.ts"

const rfc7807: Port = (request) =>
  defineRule({
    id: "operation-4xx-problem-details-rfc7807",
    severity: "warn",
    kinds: ["oas:Response"],
    visit: (node, ctx) =>
      problemResponse(request, { key: siteKey(node), value: node.value, path: node.path }, rootOf(node), {
        own: (message) => ctx.report({ message, onKey: true }),
        at: (message, at) => ctx.report({ message, at, onKey: true }),
      }),
  })

const operationResponses =
  (id: string, check: typeof missingHeaders): Port =>
  (request) =>
    defineRule({
      id,
      severity: "warn",
      once: false,
      kinds: ["oas:Operation"],
      visit: (node, ctx) =>
        check(request, node, rootOf(node), (message, at) => ctx.report({ message, at, onKey: true })),
    })

export const RESPONSE_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "operation-4xx-problem-details-rfc7807": implementation(
    "operation-4xx-problem-details-rfc7807",
    "operation-4xx-problem-details-rfc7807",
    rfc7807,
  ),
  "response-contains-header": implementation(
    "response-contains-header",
    "response-contains-header",
    operationResponses("response-contains-header", missingHeaders),
    { defaults: { names: {} } },
  ),
  "response-contains-property": implementation(
    "response-contains-property",
    "response-contains-property",
    operationResponses("response-contains-property", missingProperties),
    { defaults: { names: {} } },
  ),
}
