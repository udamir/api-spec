// The checks of `request-mime-type` and `response-mime-type` (`./tree/mime.ts`): media types must be in
// `allowedValues`; OpenAPI 2.0's `consumes`/`produces` lists and OpenAPI 3.x's `content` keys. Redocly 2.87.0
// `utils/validate-mime-type.ts` (MIT, see NOTICE).

import { getProp } from "../../../core/index.ts"
import { quote, quoteList } from "../messages.ts"
import { isRedocly, keysOf, stringsOption } from "./support.ts"
import type { NativeRuleRequest, Reports } from "./types.ts"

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
