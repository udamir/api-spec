// `operation-security-required` (Redocly's `security-defined`, its `required` facet): every operation is covered by a
// security requirement. OpenAPI: its own `security` or the document's; AsyncAPI: its own (or a trait's) non-empty
// `security`, or every server it runs on has one. `exceptions` lists paths (and methods) that need none. The native
// rule is Redocly's (no other vendor has it) with native messages; Redocly's profile also lints 3.0 `x-webhooks`.
//
// A class X tree rule: a collector of the operations (and Redocly's operations written without a value) no own
// `security` covers, reported after the walk unless the document has a root `security`; its AsyncAPI half reads the
// document at its root.

import { getProp, isObject, type JsonPath, type NativeRule, type NodeView } from "../../../core/index.ts"
import { nullMethods } from "./operations.ts"
import { unsecuredPaths } from "./security-required-async.ts"
import {
  API,
  implementation,
  isRedocly,
  lintsXWebhooks,
  METHODS,
  nativeRule,
  port,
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

/** A path item as the rule reads it: its key, kind and the node above (a tree node's view). */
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

interface Unsecured {
  root: unknown
  readonly paths: JsonPath[]
}

const operation = (node: NodeView, exceptions: readonly Exception[], state: Unsecured): void => {
  if (!isObject(node.value) || getProp(node.value, "security")) return
  if (!excepted(exceptions, pathItemKey(node.parent()), String(node.key))) state.paths.push(node.path)
}

/** Redocly visits a path item's operations written without a value (`get:`) as unsecured operations. */
const pathItem = (node: NodeView, exceptions: readonly Exception[], state: Unsecured): void => {
  const methods = nullMethods(node.value)
  if (methods.length === 0) return
  const key = pathItemKey(node)
  for (const method of methods) if (!excepted(exceptions, key, method)) state.paths.push([...node.path, method])
}

const xWebhooks = (node: NodeView, exceptions: readonly Exception[], state: Unsecured): void => {
  for (const item of xWebhookPathItems(node))
    for (const method of METHODS) {
      const value = getProp(item.value, method)
      if (!isObject(value) || getProp(value, "security")) continue
      if (!excepted(exceptions, String(item.path.at(-1)), method)) state.paths.push([...item.path, method])
    }
}

export const operationSecurityRequired = implementation({
  defaults: { exceptions: [] },
  create: (request: NativeRuleRequest): NativeRule => {
    const options = resolveOptions(request, { exceptions: [] }, { exceptions: EXCEPTIONS })
    // checked by EXCEPTIONS: the list's items
    const exceptions = [options["exceptions"]].flat().filter(isException)
    const messages = isRedocly(request) ? MESSAGES.redocly : MESSAGES.native
    const reference = isRedocly(request) ? ASYNC_REFERENCE : {}
    const webhooks = lintsXWebhooks(request)
    const tree = port<Unsecured>({
      once: false,
      kinds: {
        "oas:Operation": (node, ctx) => operation(node, exceptions, ctx.state),
        "oas:PathItem": (node, ctx) => pathItem(node, exceptions, ctx.state),
        "oas:Document": (node, ctx) => {
          ctx.state.root = node.value
          if (webhooks) xWebhooks(node, exceptions, ctx.state)
        },
        "asyncapi:Document": (node, ctx) => {
          for (const path of unsecuredPaths(node.value, versionOf(node)))
            ctx.report({ message: messages.asyncapi, path, onKey: true, ...reference })
        },
      },
      create: () => ({ root: undefined, paths: [] }),
      finalize: (ctx) => {
        const state = ctx.state
        if (state.paths.length === 0 || getProp(state.root, "security")) return
        for (const at of state.paths) ctx.report({ message: messages.openapi, at, onKey: true })
      },
    })
    const documentationUrl = isRedocly(request) ? `${REDOCLY_DOCS}/oas/security-defined` : null
    return nativeRule("operation-security-required", { families: API, documentationUrl }, tree)
  },
})
