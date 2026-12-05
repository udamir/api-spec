// Tree ports of `request-mime-type` and `response-mime-type` (`../mime.ts`; stage T1): OpenAPI 2.0's `consumes` and
// `produces` of the root and the operations; OpenAPI 3.x's media types of what the API consumer sends (an operation's
// request body, a callback's response, a webhook's response) or receives (the reverse).

import { defineRule, type NodeView, type RuleContext } from "@aspec/lint-core"
import { allowedValues, checkContent, checkList, type Direction } from "../mime.ts"
import { oasVersion } from "../support.ts"
import type { NativeRuleRequest } from "../types.ts"
import { nearest, rootOf, underPaths, underWebhooks, type Place } from "./nav.ts"
import type { Port } from "./port.ts"

/** In a callback of an operation of `paths` (Redocly's `Paths > Callback > <kind>`). */
const inPathsCallback = (node: Place, kind: string): boolean => {
  const callback = nearest(node, "oas:Callback", [kind])
  return callback !== undefined && nearest(callback, "oas:Paths", ["oas:Callback"]) !== undefined
}

/** Directly in an operation of `paths`, not in a callback (Redocly's `Paths > <kind>`). */
const inPathsOperation = (node: Place): boolean =>
  underPaths(node) && nearest(node, "oas:Callback", ["oas:Paths"]) === undefined

/** Whether a 3.x request body or response carries media types in the direction. */
const sends = (node: Place, direction: Direction): boolean => {
  const own = direction === "consumes" ? "oas:RequestBody" : "oas:Response"
  if (node.kind === own) return inPathsOperation(node)
  return inPathsCallback(node, node.kind) || underWebhooks(node)
}

const isOas2 = (node: Place): boolean => oasVersion(rootOf(node)) === "oas2"

const mime =
  (id: string, direction: Direction): Port =>
  (request: NativeRuleRequest) => {
    const list = (node: NodeView, ctx: RuleContext): void => {
      if (isOas2(node)) checkList(node, ctx, direction, request)
    }
    const content = (node: NodeView, ctx: RuleContext): void => {
      if (!isOas2(node) && sends(node, direction)) checkContent(node, ctx, request, allowedValues(request, direction))
    }
    return defineRule({
      id,
      severity: "warn",
      once: false,
      kinds: { "oas:Document": list, "oas:Operation": list, "oas:RequestBody": content, "oas:Response": content },
    })
  }

export const MIME_PORTS: Readonly<Record<string, Port>> = {
  "request-mime-type": mime("request-mime-type", "consumes"),
  "response-mime-type": mime("response-mime-type", "produces"),
}
