// Redocly's OpenAPI 3.0 `x-webhooks` (a vendor facet, D-60, D-64): Redocly types `x-webhooks` of a 3.0 document as a
// webhooks map. The model does not crawl the extension (D-57), so a rule with the facet runs its body a second time,
// after the main crawl, on a model of the webhooks alone (a 3.1 document with the same components) and reports at the
// `x-webhooks` paths. Redocly walks `x-webhooks` after `paths` and `components`, so the order of first occurrences
// (operationId uniqueness) is Redocly's.

import {
  getProp,
  getString,
  isObject,
  type JsonPath,
  type ModelNode,
  type NativePlace,
  type NativeReport,
  type NativeRuleContext,
} from "@aspec/lint-core"
import { buildModel, detectFormats, type Model } from "@aspec/lint-model"
import type { RuleBody } from "./types.ts"

const shims = new WeakMap<object, Model | null>()

const buildShim = (root: object): Model | null => {
  const hooks = getProp(root, "x-webhooks")
  if (!isObject(hooks) || getString(root, "openapi")?.startsWith("3.0") !== true) return null
  const data = {
    openapi: "3.1.0",
    info: { title: "", version: "" },
    webhooks: hooks,
    components: getProp(root, "components") ?? {},
  }
  return buildModel(data, detectFormats(data))
}

/** The model of a 3.0 document's `x-webhooks`; undefined when it has none (built once per bundle). */
export const xWebhooksModel = (root: unknown): Model | undefined => {
  if (!isObject(root)) return undefined
  let shim = shims.get(root)
  if (shim === undefined) {
    shim = buildShim(root)
    shims.set(root, shim)
  }
  return shim ?? undefined
}

/** A path of the shim at its place in the document: `webhooks/...` is written as `x-webhooks/...`. */
export const documentPath = (path: JsonPath): JsonPath =>
  path[0] === "webhooks" ? ["x-webhooks", ...path.slice(1)] : path

/** The node is reached from the webhooks (components reached only from `components` are not). */
export const inWebhooks = (node: ModelNode): boolean => {
  for (let current: ModelNode | undefined = node; current !== undefined; current = current.parent())
    if (current.path[0] === "webhooks") return true
  return false
}

const place = (item: NativePlace, current: ModelNode): NativePlace => {
  const { at, path, ...rest } = item
  return { ...rest, path: documentPath([...(at ?? current).path, ...(path ?? [])]) }
}

const remap = (report: NativeReport, current: ModelNode): NativeReport => {
  const { at, path, from, related, ...rest } = report
  return {
    ...rest,
    path: documentPath([...(at ?? current).path, ...(path ?? [])]),
    ...(from === undefined ? {} : { from: place(from, current) }),
    ...(related === undefined ? {} : { related: related.map((item) => place(item, current)) }),
  }
}

const matches = (on: readonly string[], node: ModelNode): boolean =>
  on.includes(node.kind) || node.canonical.some((kind) => on.includes(kind))

/** Runs a body's `check` on the nodes of the `x-webhooks` model, reporting at the document's paths. */
const replay = (body: RuleBody, shim: Model, state: unknown, context: NativeRuleContext): void => {
  let current: ModelNode | undefined
  const shimContext: NativeRuleContext = {
    ...context,
    root: shim.data,
    nodes: (kind) => shim.nodes(kind).filter(inWebhooks),
    // oxlint-disable-next-line typescript/no-non-null-assertion -- reports are made only while a node is checked
    report: (report) => context.report(remap(report, current!)),
  }
  shim.visit((node) => {
    if (!matches(body.on, node) || !inWebhooks(node)) return
    current = node
    body.check?.(node, shimContext, state)
  })
}

/** The body, also run on Redocly's `x-webhooks` of OpenAPI 3.0 documents before its own `finalize`. */
export const withXWebhooks = (body: RuleBody): RuleBody => ({
  ...body,
  finalize: (state, context) => {
    const shim = xWebhooksModel(context.root)
    if (shim !== undefined) replay(body, shim, state, context)
    body.finalize?.(state, context)
  },
})
