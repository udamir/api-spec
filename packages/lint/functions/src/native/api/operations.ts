// Operation identifiers (C4b): `operation-operationId` (native: Spectral's predicate and scope; Redocly:
// `Root > PathItem > Operation`), `operation-operationId-unique` and `operation-operationId-valid-in-url` (common
// predicates on every operation). Redocly 2.87.0 `rules/common/operation-operationId*.ts` (MIT, see NOTICE).

import { getProp, isObject, type JsonPath, type ModelNode, type NativeRuleContext } from "@aspec/lint-core"
import { missing, notUnique, quote } from "../messages.ts"
import { reportAt } from "./schemas.ts"
import {
  asyncApiMajor,
  implementation,
  isRedocly,
  keysOf,
  located,
  oasVersion,
  pathItemOperations,
  printed,
  rawNode,
} from "./support.ts"
import type { NativeRuleImplementation, RuleBody } from "./types.ts"
import { compareOrder, seenSet, walkOrder } from "./walk.ts"
import { nearest, walkPath } from "./tree/nav.ts"

/** The operations of Spectral's `#OperationObject`: the eight methods of the path items of `paths`. */
const SPECTRAL_METHODS: ReadonlySet<string> = new Set([
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
])

export const isPathsOperation = (node: ModelNode): boolean => {
  const item = node.parent()
  return (
    SPECTRAL_METHODS.has(String(node.key)) &&
    item?.kind === "oas:PathItem" &&
    rawNode(item).parent()?.kind === "oas:Paths"
  )
}

/** An AsyncAPI 2 operation (`channels.*.publish`, `subscribe`): Spectral's AsyncAPI scope. */
const isAsyncApi2Operation = (node: ModelNode, context: NativeRuleContext): boolean =>
  node.kind === "asyncapi:Operation" && asyncApiMajor(context.root, "2.")

/** Redocly's `Root > PathItem > Operation`: an operation of a path item that is not inside another operation. */
const isRootPathItemOperation = (node: ModelNode): boolean => {
  const item = nearest(node, "oas:PathItem")
  return item !== undefined && nearest(item, "oas:Operation") === undefined
}

/** Redocly's messages of a missing and an empty `operationId`. */
export const OPERATION_ID = {
  missing: "Operation object should contain `operationId` field.",
  empty: "Operation object `operationId` must be non-empty string.",
}

/** Redocly's `validateDefinedAndNonEmpty` for `operationId` of an operation at an absolute path. */
const definedAndNonEmpty = (node: ModelNode, context: NativeRuleContext, operation: unknown, path: JsonPath): void => {
  if (!isObject(operation)) return
  const value = operation["operationId"]
  const at = [...path, "operationId"]
  if (value === undefined) reportAt(context, node, { message: OPERATION_ID.missing, path: at, onKey: true })
  else if (!value) reportAt(context, node, { message: OPERATION_ID.empty, path: at, onKey: true })
}

/** The operations of `components.callbacks`: Redocly's `Root > PathItem` also activates on their path items. */
const componentCallbacks = (node: ModelNode, context: NativeRuleContext): void => {
  const callbacks = getProp(node.value, "callbacks")
  const items = keysOf(callbacks).flatMap((name) => {
    const target = located(context.root, getProp(callbacks, name), [...node.path, "callbacks", name])
    if (target === undefined) return []
    return keysOf(target.value).flatMap(
      (key) => located(context.root, getProp(target.value, key), [...target.path, key]) ?? [],
    )
  })
  for (const item of items)
    for (const operation of pathItemOperations(item.value, item.path))
      definedAndNonEmpty(node, context, operation.value, operation.path)
}

const operationIdBody = (redocly: boolean): RuleBody => ({
  on: ["oas:Operation", "asyncapi:Operation", "oas:Components"],
  families: ["openapi", "asyncapi"],
  check: (node, context) => {
    if (redocly) {
      if (node.kind === "oas:Components") componentCallbacks(node, context)
      else if (node.kind === "oas:Operation" && isRootPathItemOperation(node))
        definedAndNonEmpty(node, context, node.value, node.path)
      return
    }
    if (node.kind === "oas:Components" || !isObject(node.value)) return
    if (!isPathsOperation(node) && !isAsyncApi2Operation(node, context)) return
    if (!getProp(node.value, "operationId"))
      context.report({ message: missing("Operation", "operationId"), path: ["operationId"], onKey: true })
  },
})

/** The operations a uniqueness or URL check sees: every OpenAPI operation once, and AsyncAPI 2's natively. */
const checkedOperation = (node: ModelNode, context: NativeRuleContext, redocly: boolean): boolean =>
  node.kind === "oas:Operation"
    ? oasVersion(context.root) !== undefined
    : !redocly && isAsyncApi2Operation(node, context)

interface UniqueState {
  readonly seen: ReturnType<typeof seenSet>
  /** The operations with an id, in the order the rule's walk meets them. */
  readonly operations: {
    readonly node: ModelNode
    readonly id: unknown
    readonly order: number[]
    /** The context the operation was met in (the x-webhooks replay reports at the document's paths). */
    readonly context: NativeRuleContext
  }[]
}

const uniqueBody = (redocly: boolean): RuleBody<UniqueState> => ({
  on: ["oas:Operation", "asyncapi:Operation"],
  families: ["openapi", "asyncapi"],
  create: () => ({ seen: seenSet(), operations: [] }),
  check: (node, context, state) => {
    if (!checkedOperation(node, context, redocly) || !state.seen.first(node.value)) return
    const id = getProp(node.value, "operationId")
    if (id) state.operations.push({ node, id, order: redocly ? walkOrder(context.root, walkPath(node)) : [], context })
  },
  finalize: (state) => {
    const ids = new Set<unknown>()
    for (const { node, id, context } of state.operations.toSorted((a, b) => compareOrder(a.order, b.order))) {
      if (!ids.has(id)) ids.add(id)
      // Redocly reports at `location.child([operationId])`: the member named by the id's value
      else if (redocly)
        context.report({ message: "Every operation must have a unique `operationId`.", at: node, path: [printed(id)] })
      else
        context.report({
          message: notUnique("Operation ID", id),
          at: node,
          path: ["operationId"],
        })
    }
  },
})

// oxlint-disable-next-line no-useless-escape -- Redocly's expression, as written
export const URL_SAFE = /^[A-Za-z0-9-._~:/?#\[\]@!\$&'()*+,;=]*$/

export const urlUnsafe = (redocly: boolean, id: unknown): string =>
  redocly
    ? "Operation `operationId` should not have URL invalid characters."
    : `Operation ID ${quote(id)} contains characters that are not valid in a URL`

const urlSafeBody = (redocly: boolean): RuleBody<ReturnType<typeof seenSet>> => ({
  on: ["oas:Operation"],
  create: seenSet,
  check: (node, context, seen) => {
    if (!checkedOperation(node, context, redocly) || !seen.first(node.value)) return
    const id = getProp(node.value, "operationId")
    if (!id || URL_SAFE.test(printed(id))) return
    context.report({ message: urlUnsafe(redocly, id), path: ["operationId"] })
  },
})

export const OPERATION_RULES: Readonly<Record<string, NativeRuleImplementation>> = {
  "operation-operationId": implementation("operation-operationId", "operation-operationId", (request) =>
    operationIdBody(isRedocly(request)),
  ),
  "operation-operationId-unique": implementation(
    "operation-operationId-unique",
    "operation-operationId-unique",
    (request) => uniqueBody(isRedocly(request)),
  ),
  "operation-operationId-valid-in-url": implementation(
    "operation-operationId-valid-in-url",
    "operation-operationId-url-safe",
    (request) => urlSafeBody(isRedocly(request)),
  ),
}
