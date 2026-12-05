// The class X rules of the group as tree rules (stage T2): collectors whose state the walk fills and whose reports
// `finalize` makes. `operation-security-required` collects the operations (and Redocly's operations written without a
// value) no own `security` covers and reports them unless the document has a root `security`; its AsyncAPI half reads
// the document at its root. Redocly's `no-duplicated-tag-names` collects every tag visit and reports in Redocly's walk
// order (the members of the document in its type tree's order), as the v1 rule does.

import { getProp, isObject, type JsonPath, type NodeView, type RuleContext } from "@aspec/lint-core"
import { nullMethods } from "../operations.ts"
import { ASYNC_REFERENCE, EXCEPTIONS, excepted, isException, MESSAGES, pathItemKey } from "../security-required.ts"
import { unsecuredPaths } from "../security-required-async.ts"
import { isRedocly, lintsXWebhooks, METHODS, resolveOptions, xWebhookPathItems, type SpecVersion } from "../support.ts"
import { duplicateTags, ignoreCaseOf, TAG_KINDS, type MetTag } from "../tags.ts"
import type { NativeRuleRequest } from "../types.ts"
import { port, versionOf, type Port } from "./support.ts"

// ---------------------------------------------------------------- operation-security-required

interface Unsecured {
  root: unknown
  readonly paths: JsonPath[]
}

type Exceptions = readonly { readonly path: string; readonly methods?: readonly string[] }[]

const operation = (node: NodeView, exceptions: Exceptions, state: Unsecured): void => {
  if (!isObject(node.value) || getProp(node.value, "security")) return
  if (!excepted(exceptions, pathItemKey(node.parent()), String(node.key))) state.paths.push(node.path)
}

/** Redocly visits a path item's operations written without a value (`get:`) as unsecured operations. */
const pathItem = (node: NodeView, exceptions: Exceptions, state: Unsecured): void => {
  const methods = nullMethods(node.value)
  if (methods.length === 0) return
  const key = pathItemKey(node)
  for (const method of methods) if (!excepted(exceptions, key, method)) state.paths.push([...node.path, method])
}

const xWebhooks = (node: NodeView, exceptions: Exceptions, state: Unsecured): void => {
  for (const item of xWebhookPathItems(node))
    for (const method of METHODS) {
      const value = getProp(item.value, method)
      if (!isObject(value) || getProp(value, "security")) continue
      if (!excepted(exceptions, String(item.path.at(-1)), method)) state.paths.push([...item.path, method])
    }
}

export const operationSecurityRequired: Port = (request: NativeRuleRequest) => {
  const options = resolveOptions(request, { exceptions: [] }, { exceptions: EXCEPTIONS })
  const exceptions = [options["exceptions"]].flat().filter(isException)
  const messages = isRedocly(request) ? MESSAGES.redocly : MESSAGES.native
  const reference = isRedocly(request) ? ASYNC_REFERENCE : {}
  const webhooks = lintsXWebhooks(request)
  return port<Unsecured>({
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
}

// ---------------------------------------------------------------- no-duplicated-tag-names (Redocly)

interface Tags {
  version: SpecVersion | null
  readonly tags: MetTag[]
}

const tagVisit = (node: NodeView, ctx: RuleContext<Tags>): void => {
  const state = ctx.state
  if (state.version === null) state.version = versionOf(node)
  state.tags.push({ value: node.value, path: node.path })
}

/** Redocly's `no-duplicated-tag-names`: one set of names for the document, reported in its walk order. */
export const redoclyDuplicatedTagNames = (request: NativeRuleRequest) => {
  const ignoreCase = ignoreCaseOf(request)
  return port<Tags>({
    once: false,
    kinds: Object.fromEntries(TAG_KINDS.map((kind) => [kind, tagVisit])),
    create: () => ({ version: null, tags: [] }),
    finalize: (ctx) => {
      const { version, tags } = ctx.state
      if (version === null) return
      duplicateTags(version, tags, ignoreCase, (problem) => ctx.report(problem))
    },
  })
}
