// Tree ports of the operation identifier rules (`../operations.ts`; stage T1): `operation-operationId` (natively
// Spectral's scope: the operations of `paths` and AsyncAPI 2's; Redocly's `Root > PathItem > Operation` and the path
// items of `components.callbacks`) and `operation-operationId-valid-in-url` (every OpenAPI operation once).
// `operation-operationId-unique` is a collector and stays on the v1 adapter (stage T2).

import { defineRule, getProp, isObject, type JsonPath, type RuleContext } from "@aspec/lint-core"
import { missing } from "../../messages.ts"
import { OPERATION_ID, URL_SAFE, urlUnsafe } from "../operations.ts"
import { asyncApiMajor, isRedocly, keysOf, located, oasVersion, pathItemOperations, printed } from "../support.ts"
import { isPathsOperation, nearest, rootOf, type Place } from "./nav.ts"
import type { Port } from "./port.ts"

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

export const OPERATION_PORTS: Readonly<Record<string, Port>> = {
  "operation-operationId": operationId,
  "operation-operationId-valid-in-url": validInUrl,
}
