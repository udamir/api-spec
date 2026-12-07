// Operation checks (C4b): `operation-parameters` (natively Spectral's `oasOpParams` on the operations of `paths`;
// Redocly's `operation-parameters-unique` on every path item and operation), `operation-success-response` (natively
// Spectral's codes; Redocly's `operation-2xx-response`) and `operation-4xx-response` (productized from the design 13
// PoC; Redocly's behaviour under both profiles, chapter 15 `behaviour: redocly`; `excludedMethods` skips operations by
// method): Redocly's `Paths > Responses` and, with `validateWebhooks`, `WebhooksMap > Responses`. The checks are
// `../operation-checks.ts`'. Redocly 2.87.0 `rules/common/operation-4xx-response.ts` (MIT, see NOTICE).

import { defineRule, getProp, type NodeView, type RuleContext } from "../../../../core/index.ts"
import {
  hasRedoclySuccess,
  NATIVE_CODES,
  nativeSuccess,
  redoclyUnique,
  REDOCLY_SUCCESS,
  spectralParameters,
} from "../operation-checks.ts"
import { isRedocly, keysOf, option, stringsOption } from "../support.ts"
import type { NativeRuleImplementation, NativeRuleRequest } from "../types.ts"
import { isPathsOperation, nearest, rootOf, underPaths, underWebhooks, type Place } from "./nav.ts"
import { implementation, type Port } from "./port.ts"

/** The messages of a missing `4XX` response, and its codes. */
const REDOCLY = "Operation must have at least one `4XX` response."
const NATIVE = "Operation has no 4XX response"
const CODE = /^4[0-9Xx]{2}$/

const parameters: Port = (request) =>
  isRedocly(request)
    ? defineRule({
        id: "operation-parameters",
        severity: "warn",
        once: false,
        kinds: ["oas:PathItem", "oas:Operation"],
        visit: (node, ctx) => redoclyUnique(node, ctx, rootOf(node)),
      })
    : defineRule({
        id: "operation-parameters",
        severity: "warn",
        once: false,
        kinds: ["oas:Operation"],
        visit: (node, ctx) => {
          if (isPathsOperation(node)) spectralParameters(node, ctx, request, rootOf(node))
        },
      })

/** Redocly's `Paths > …` and, with `validateWebhooks`, `WebhooksMap > …`. */
const inScope = (node: Place, request: NativeRuleRequest): boolean =>
  underPaths(node) || (underWebhooks(node) && option(request, "validateWebhooks") === true)

// Redocly walks `responses: null` as a Responses object without codes; the walk makes no node of it
const nullResponses = (node: NodeView, ctx: RuleContext, request: NativeRuleRequest, message: string): void => {
  if (getProp(node.value, "responses") === null && inScope(node, request))
    ctx.report({ message, path: ["responses"], onKey: true })
}

const success: Port = (request) =>
  isRedocly(request)
    ? defineRule({
        id: "operation-success-response",
        severity: "warn",
        once: false,
        kinds: {
          "oas:Operation": (node, ctx) => nullResponses(node, ctx, request, REDOCLY_SUCCESS),
          "oas:Responses": (node, ctx) => {
            if (inScope(node, request) && !hasRedoclySuccess(node.value, request))
              ctx.report({ message: REDOCLY_SUCCESS, onKey: true })
          },
        },
      })
    : defineRule({
        id: "operation-success-response",
        severity: "warn",
        once: false,
        kinds: ["oas:Operation"],
        visit: (node, ctx) => {
          if (isPathsOperation(node)) nativeSuccess(node, ctx, request, rootOf(node))
        },
      })

/** The method of an operation is in `excludedMethods`. */
const excluded = (operation: Place, request: NativeRuleRequest): boolean => {
  const methods = (stringsOption(request, "excludedMethods") ?? []).map((method) => method.toLowerCase())
  return methods.includes(String(operation.path.at(-1)).toLowerCase())
}

const checked = (operation: Place | undefined, request: NativeRuleRequest): boolean =>
  operation !== undefined && inScope(operation, request) && !excluded(operation, request)

const response4xx: Port = (request) => {
  const message = isRedocly(request) ? REDOCLY : NATIVE
  return defineRule({
    id: "operation-4xx-response",
    severity: "warn",
    once: false,
    kinds: {
      "oas:Operation": (node, ctx) => {
        if (checked(node, request)) nullResponses(node, ctx, request, message)
      },
      "oas:Responses": (node, ctx) => {
        if (checked(nearest(node, "oas:Operation"), request) && !keysOf(node.value).some((code) => CODE.test(code)))
          ctx.report({ message, onKey: true })
      },
    },
  })
}

export const OPERATION_CHECK_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "operation-parameters": implementation("operation-parameters", "operation-parameters-unique", parameters),
  "operation-success-response": implementation("operation-success-response", "operation-2xx-response", success, {
    defaults: { codes: [...NATIVE_CODES], allowDefault: false, validateWebhooks: false, disallowDefault: false },
  }),
}

export const RESPONSE_4XX_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "operation-4xx-response": implementation("operation-4xx-response", "operation-4xx-response", response4xx, {
    defaults: { validateWebhooks: false, excludedMethods: [] },
  }),
}
