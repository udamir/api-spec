// `operation-security-required` (Redocly's `security-defined`, its `required` facet): every operation is covered by a
// security requirement. OpenAPI: its own `security` or the document's; AsyncAPI: its own (or a trait's) non-empty
// `security`, or every server it runs on has one. `exceptions` lists paths (and methods) that need none. The native
// rule is Redocly's (no other vendor has it) with native messages; Redocly's profile also lints 3.0 `x-webhooks`.

import {
  getProp,
  isObject,
  type JsonPath,
  type ModelNode,
  type NativeRule,
  type NativeRuleContext,
} from "@aspec/lint-core"
import { nullMethods } from "./operations.ts"
import { asyncUnsecured } from "./security-required-async.ts"
import {
  API,
  documentNode,
  implementation,
  isRedocly,
  lintsXWebhooks,
  METHODS,
  nativeRule,
  REDOCLY_DOCS,
  resolveOptions,
  versionOf,
  xWebhookPathItems,
  type OptionCheck,
} from "./support.ts"
import type { NativeRuleRequest } from "./types.ts"

interface Exception {
  readonly path: string
  readonly methods?: readonly string[]
}

export const isException = (item: unknown): item is Exception => {
  const methods = getProp(item, "methods")
  return (
    typeof getProp(item, "path") === "string" &&
    (methods === undefined || (Array.isArray(methods) && methods.every((m: unknown) => typeof m === "string")))
  )
}

const isExceptions = (value: unknown): value is readonly Exception[] => Array.isArray(value) && value.every(isException)

export const EXCEPTIONS: OptionCheck = { expected: "an array of { path, methods } objects", test: isExceptions }

export const excepted = (exceptions: readonly Exception[], path: string, method: string): boolean =>
  exceptions.some(
    (item) =>
      item.path === path && (item.methods === undefined || item.methods.some((m) => m.toLowerCase() === method)),
  )

interface Unsecured {
  readonly at: ModelNode
  readonly path: JsonPath
}

interface State {
  readonly unsecured: Unsecured[]
}

/** A path item as the rule reads it: its key, kind and the node above (a model node or a tree node's view). */
export interface ItemPlace {
  readonly key: string | number | undefined
  readonly kind: string
  parent(): ItemPlace | undefined
}

/** The key a path item is written under (its reference site's for a `$ref`'d one): Redocly's `PathItem` key. */
export const pathItemKey = (item: ItemPlace | undefined): string => {
  const parent = item?.parent()
  return String((parent?.kind === "oas:Reference" ? parent : item)?.key ?? "")
}

/** The key of the path item an operation belongs to, and the operation's method. */
const placeOf = (node: ModelNode): { path: string; method: string } => ({
  path: pathItemKey(node.parent()),
  method: String(node.key),
})

const collectOpenApi = (node: ModelNode, exceptions: readonly Exception[], state: State): void => {
  if (!isObject(node.value) || getProp(node.value, "security")) return
  const { path, method } = placeOf(node)
  if (!excepted(exceptions, path, method)) state.unsecured.push({ at: node, path: [] })
}

/** Redocly visits a path item's operations written without a value (`get:`) as unsecured operations. */
const collectNull = (node: ModelNode, exceptions: readonly Exception[], state: State): void => {
  for (const method of nullMethods(node.value))
    if (!excepted(exceptions, pathItemKey(node), method)) state.unsecured.push({ at: node, path: [method] })
}

const collectXWebhooks = (node: ModelNode, exceptions: readonly Exception[], state: State): void => {
  for (const item of xWebhookPathItems(node))
    for (const method of METHODS) {
      const operation = getProp(item.value, method)
      if (!isObject(operation) || getProp(operation, "security")) continue
      if (!excepted(exceptions, String(item.path.at(-1)), method))
        state.unsecured.push({ at: node, path: [...item.path, method] })
    }
}

export const MESSAGES = {
  redocly: {
    openapi: "Every operation should have security defined on it or on the root level.",
    asyncapi: "Every operation should have security defined on it.",
  },
  native: {
    openapi: 'Operation has no "security", and the API has none',
    asyncapi: 'Operation has no "security", and not every server it uses has one',
  },
}

/** Redocly's AsyncAPI `security-defined` links its own page. */
export const ASYNC_REFERENCE = { documentationUrl: `${REDOCLY_DOCS}/async/security-defined` }

const report = (
  context: NativeRuleContext,
  unsecured: readonly Unsecured[],
  message: string,
  reference: { readonly documentationUrl?: string } = {},
): void => {
  for (const { at, path } of unsecured) context.report({ message, at, path, onKey: true, ...reference })
}

export const operationSecurityRequired = implementation({
  defaults: { exceptions: [] },
  create: (request: NativeRuleRequest): NativeRule => {
    const options = resolveOptions(request, { exceptions: [] }, { exceptions: EXCEPTIONS })
    // checked by EXCEPTIONS: the list's items
    const exceptions = [options["exceptions"]].flat().filter(isException)
    const messages = isRedocly(request) ? MESSAGES.redocly : MESSAGES.native
    const xWebhooks = lintsXWebhooks(request)
    return nativeRule<State>("operation-security-required", {
      on: ["oas:Operation", "oas:PathItem", "oas:Document", "asyncapi:Document"],
      families: API,
      documentationUrl: isRedocly(request) ? `${REDOCLY_DOCS}/oas/security-defined` : null,
      create: () => ({ unsecured: [] }),
      check: (node, context, state) => {
        if (node.kind === "oas:Operation") collectOpenApi(node, exceptions, state)
        else if (node.kind === "oas:PathItem") collectNull(node, exceptions, state)
        else if (node.kind === "oas:Document" && xWebhooks) collectXWebhooks(node, exceptions, state)
        else if (node.kind === "asyncapi:Document")
          report(
            context,
            asyncUnsecured(node, context, versionOf(node)),
            messages.asyncapi,
            isRedocly(request) ? ASYNC_REFERENCE : {},
          )
      },
      finalize: (state, context) => {
        const first = state.unsecured[0]
        if (first === undefined || getProp(documentNode(first.at).value, "security")) return
        report(context, state.unsecured, messages.openapi)
      },
    })
  },
})
