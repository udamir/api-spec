// Operation identifiers (C4b): `operation-operationId` (natively Spectral's scope: the operations of `paths` and
// AsyncAPI 2's; Redocly's `Root > PathItem > Operation` and the path items of `components.callbacks`) and
// `operation-operationId-valid-in-url` (every OpenAPI operation once). `operation-operationId-unique` is a collector:
// each checked operation with an id once, sorted in `finalize` by Redocly's walk order under its profile; with
// Redocly's `x-webhooks` facet the operations of the 3.0 `x-webhooks` model are collected in `finalize` first (the port
// owns the facet: no generic replay). Redocly 2.87.0 `rules/common/operation-operationId*.ts` (MIT, see NOTICE).

import {
  defineRule,
  getProp,
  isObject,
  type JsonPath,
  type ModelNode,
  type RuleContext,
} from "../../../../core/index.ts"
import { missing, notUnique, quote } from "../../messages.ts"
import { asyncApiMajor, isRedocly, keysOf, located, oasVersion, pathItemOperations, printed } from "../support.ts"
import type { NativeRuleImplementation } from "../types.ts"
import { compareOrder, walkOrder } from "../walk.ts"
import { hasVendorFacet } from "../../types.ts"
import { isPathsOperation, nearest, rootOf, walkPath, type Place } from "./nav.ts"
import { implementation, type Port } from "./port.ts"
import { documentPath, inWebhooks, xWebhooksModel } from "./x-webhooks.ts"

/** Redocly's messages of a missing and an empty `operationId`. */
const OPERATION_ID = {
  missing: "Operation object should contain `operationId` field.",
  empty: "Operation object `operationId` must be non-empty string.",
}

// oxlint-disable-next-line no-useless-escape -- Redocly's expression, as written
const URL_SAFE = /^[A-Za-z0-9-._~:/?#\[\]@!\$&'()*+,;=]*$/

const urlUnsafe = (redocly: boolean, id: unknown): string =>
  redocly
    ? "Operation `operationId` should not have URL invalid characters."
    : `Operation ID ${quote(id)} contains characters that are not valid in a URL`

/** An AsyncAPI 2 operation (`channels.*.publish`, `subscribe`): Spectral's AsyncAPI scope. */
const isAsyncApi2Operation = (node: Place): boolean =>
  node.kind === "asyncapi:Operation" && asyncApiMajor(rootOf(node), "2.")

/** Redocly's `Root > PathItem > Operation`: an operation of a path item that is not inside another operation. */
const isRootPathItemOperation = (node: Place): boolean => {
  const item = nearest(node, "oas:PathItem")
  return item !== undefined && nearest(item, "oas:Operation") === undefined
}

/** Redocly's `validateDefinedAndNonEmpty` for `operationId` of an operation at an absolute path. */
const definedAndNonEmpty = (ctx: RuleContext, operation: unknown, path: JsonPath): void => {
  if (!isObject(operation)) return
  const value = operation["operationId"]
  const at = [...path, "operationId"]
  if (value === undefined) ctx.report({ message: OPERATION_ID.missing, at, onKey: true })
  else if (!value) ctx.report({ message: OPERATION_ID.empty, at, onKey: true })
}

/** The operations of `components.callbacks`: Redocly's `Root > PathItem` also activates on their path items. */
const componentCallbacks = (node: Place, ctx: RuleContext): void => {
  const root = rootOf(node)
  const callbacks = getProp(node.value, "callbacks")
  const items = keysOf(callbacks).flatMap((name) => {
    const target = located(root, getProp(callbacks, name), [...node.path, "callbacks", name])
    if (target === undefined) return []
    return keysOf(target.value).flatMap((key) => located(root, getProp(target.value, key), [...target.path, key]) ?? [])
  })
  for (const item of items)
    for (const operation of pathItemOperations(item.value, item.path))
      definedAndNonEmpty(ctx, operation.value, operation.path)
}

const operationId: Port = (request) =>
  isRedocly(request)
    ? defineRule({
        id: "operation-operationId",
        severity: "warn",
        once: false,
        kinds: {
          "oas:Components": componentCallbacks,
          "oas:Operation": (node, ctx) => {
            if (isRootPathItemOperation(node)) definedAndNonEmpty(ctx, node.value, node.path)
          },
        },
      })
    : defineRule({
        id: "operation-operationId",
        severity: "warn",
        once: false,
        kinds: ["oas:Operation", "asyncapi:Operation"],
        visit: (node, ctx) => {
          if (!isObject(node.value) || (!isPathsOperation(node) && !isAsyncApi2Operation(node))) return
          if (!getProp(node.value, "operationId"))
            ctx.report({ message: missing("Operation", "operationId"), path: ["operationId"], onKey: true })
        },
      })

const validInUrl: Port = (request) =>
  defineRule({
    id: "operation-operationId-valid-in-url",
    severity: "warn",
    kinds: ["oas:Operation"],
    visit: (node, ctx) => {
      const id = getProp(node.value, "operationId")
      if (oasVersion(rootOf(node)) === undefined || !id || URL_SAFE.test(printed(id))) return
      ctx.report({ message: urlUnsafe(isRedocly(request), id), path: ["operationId"] })
    },
  })

/** An operation with an id, where it is reported and its rank in Redocly's walk. */
interface Identified {
  readonly path: JsonPath
  readonly id: unknown
  readonly order: readonly number[]
}

interface UniqueState {
  root: unknown
  readonly seen: WeakSet<object>
  readonly operations: Identified[]
}

/** The operations a uniqueness check sees: every OpenAPI operation once, and AsyncAPI 2's natively. */
const checked = (kind: string, root: unknown, redocly: boolean): boolean =>
  kind === "oas:Operation"
    ? oasVersion(root) !== undefined
    : !redocly && kind === "asyncapi:Operation" && asyncApiMajor(root, "2.")

const first = (state: UniqueState, value: unknown): boolean => {
  if (typeof value !== "object" || value === null || state.seen.has(value)) return false
  state.seen.add(value)
  return true
}

/** The operations of Redocly's 3.0 `x-webhooks` (the model of the webhooks alone), at the document's paths. */
const xWebhookOperations = (state: UniqueState): void => {
  const shim = xWebhooksModel(state.root)
  if (shim === undefined) return
  shim.visit((node: ModelNode) => {
    if (node.kind !== "oas:Operation" || !inWebhooks(node) || !first(state, node.value)) return
    const id = getProp(node.value, "operationId")
    if (id) state.operations.push({ path: documentPath(node.path), id, order: walkOrder(shim.data, walkPath(node)) })
  })
}

const uniquePort: Port = (request) => {
  const redocly = isRedocly(request)
  const webhooks = hasVendorFacet(request, "x-webhooks")
  return defineRule<UniqueState>({
    id: "operation-operationId-unique",
    severity: "warn",
    families: ["openapi", "asyncapi"],
    once: false,
    kinds: ["Api", "oas:Operation", "asyncapi:Operation"],
    create: () => ({ root: undefined, seen: new WeakSet(), operations: [] }),
    visit: (node, ctx) => {
      const state = ctx.state
      if (node.parent() === undefined) state.root = node.value
      if (!checked(node.kind, state.root, redocly) || !first(state, node.value)) return
      const id = getProp(node.value, "operationId")
      if (id)
        state.operations.push({ path: node.path, id, order: redocly ? walkOrder(state.root, walkPath(node)) : [] })
    },
    finalize: (ctx) => {
      const state = ctx.state
      if (webhooks) xWebhookOperations(state)
      const ids = new Set<unknown>()
      for (const { path, id } of state.operations.toSorted((a, b) => compareOrder(a.order, b.order))) {
        if (!ids.has(id)) ids.add(id)
        // Redocly reports at `location.child([operationId])`: the member named by the id's value
        else if (redocly)
          ctx.report({ message: "Every operation must have a unique `operationId`.", at: [...path, printed(id)] })
        else ctx.report({ message: notUnique("Operation ID", id), at: [...path, "operationId"] })
      }
    },
  })
}

const OPERATION_FAMILIES = { families: ["openapi", "asyncapi"] } as const

export const OPERATION_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "operation-operationId": implementation(
    "operation-operationId",
    "operation-operationId",
    operationId,
    OPERATION_FAMILIES,
  ),
  "operation-operationId-unique": implementation(
    "operation-operationId-unique",
    "operation-operationId-unique",
    uniquePort,
    { ...OPERATION_FAMILIES, ownsFacet: true },
  ),
  "operation-operationId-valid-in-url": implementation(
    "operation-operationId-valid-in-url",
    "operation-operationId-url-safe",
    validInUrl,
  ),
}
