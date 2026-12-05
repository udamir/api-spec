// `request-mime-type` and `response-mime-type` (C4b, Redocly-only rules; native: Redocly's behaviour without its
// `x-webhooks` facet): media types of requests and responses must be in `allowedValues`. A request is what the API
// consumer sends: an operation's request body, a callback's response, a webhook's response (and the reverse for
// responses). OpenAPI 2.0: `consumes`/`produces` of the root and of every operation. Redocly 2.87.0
// `rules/oas{2,3}/{request,response}-mime-type.ts`, `utils/validate-mime-type.ts` (MIT, see NOTICE).

import { getProp, type ModelNode } from "@aspec/lint-core"
import { quote, quoteList } from "../messages.ts"
import { implementation, isRedocly, keysOf, oasVersion, stringsOption } from "./support.ts"
import type { NativeRuleRequest, Reports, RuleBody } from "./types.ts"
import { nearest, underPaths, underWebhooks } from "./tree/nav.ts"

export type Direction = "consumes" | "produces"

export const allowedValues = (request: NativeRuleRequest, direction: Direction): readonly string[] => {
  const values = stringsOption(request, "allowedValues")
  if (values === undefined)
    throw new Error(
      `Parameter "allowedValues" is not provided for "${direction === "consumes" ? "request" : "response"}-mime-type" rule`,
    )
  return values
}

const notAllowed = (request: NativeRuleRequest, mime: unknown, allowed: readonly string[]): string =>
  isRedocly(request)
    ? `Mime type "${String(mime)}" is not allowed`
    : `Media type ${quote(mime)} is not allowed; allowed: ${allowed.length === 0 ? "none" : quoteList(allowed)}`

/** OpenAPI 2.0: `consumes` or `produces` of the root or an operation, each value not allowed at its first index. */
export const checkList = (
  node: { readonly value: unknown },
  context: Reports,
  direction: Direction,
  request: NativeRuleRequest,
): void => {
  const list = getProp(node.value, direction)
  if (!Array.isArray(list)) return
  const allowed = allowedValues(request, direction)
  // Redocly reports at `location.child(index)`: the index below the root or operation, not below the list
  const base = isRedocly(request) ? [] : [direction]
  for (const mime of list as unknown[])
    if (typeof mime !== "string" || !allowed.includes(mime))
      context.report({ message: notAllowed(request, mime, allowed), path: [...base, list.indexOf(mime)], onKey: true })
}

/** OpenAPI 3.x: the keys of `content`. */
export const checkContent = (
  node: { readonly value: unknown },
  context: Reports,
  request: NativeRuleRequest,
  allowed: readonly string[],
): void => {
  for (const mime of keysOf(getProp(node.value, "content")))
    if (!allowed.includes(mime))
      context.report({ message: notAllowed(request, mime, allowed), path: ["content", mime], onKey: true })
}

/** In a callback of an operation of `paths` (Redocly's `Paths > Callback > <kind>`). */
const inPathsCallback = (node: ModelNode, kind: string): boolean => {
  const callback = nearest(node, "oas:Callback", [kind])
  return callback !== undefined && nearest(callback, "oas:Paths", ["oas:Callback"]) !== undefined
}

/** Directly in an operation of `paths`, not in a callback (Redocly's `Paths > <kind>`). */
const inPathsOperation = (node: ModelNode): boolean =>
  underPaths(node) && nearest(node, "oas:Callback", ["oas:Paths"]) === undefined

/** Whether a 3.x request body or response carries media types in the direction. */
const sends = (node: ModelNode, direction: Direction): boolean => {
  const own = direction === "consumes" ? "oas:RequestBody" : "oas:Response"
  if (node.kind === own) return inPathsOperation(node)
  return inPathsCallback(node, node.kind) || underWebhooks(node)
}

const mimeBody =
  (direction: Direction) =>
  (request: NativeRuleRequest): RuleBody => ({
    on: ["oas:Document", "oas:Operation", "oas:RequestBody", "oas:Response"],
    check: (node, context) => {
      const oas2 = oasVersion(context.root) === "oas2"
      if (oas2 && (node.kind === "oas:Document" || node.kind === "oas:Operation")) {
        checkList(node, context, direction, request)
      } else if (!oas2 && (node.kind === "oas:RequestBody" || node.kind === "oas:Response") && sends(node, direction))
        checkContent(node, context, request, allowedValues(request, direction))
    },
  })

export const MIME_RULES = {
  // `allowedValues` is required (Redocly's error when it is missing); declared for its type
  "request-mime-type": implementation("request-mime-type", "request-mime-type", mimeBody("consumes"), {
    allowedValues: [],
  }),
  "response-mime-type": implementation("response-mime-type", "response-mime-type", mimeBody("produces"), {
    allowedValues: [],
  }),
}
