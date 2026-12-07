// The checks of declarative rules read model nodes (`ModelNode`: kind, canonical kinds, value, key, path, parent,
// canonical properties). On the tree engine a tree rule sees a node view instead: this is the `ModelNode` of a visit,
// read from the view while the visit runs (the view is updated in place, so it is never kept), and the check
// environment of the visit.

import {
  pathToPointer,
  type Format,
  type FormatFamily,
  type JsonPath,
  type ModelNode,
  type NodeView,
  type ParentView,
  type RuleContext,
} from "../../core/index.ts"
import { ALL_FORMATS, detectFormats } from "../../model/index.ts"
import type { CheckEnv, RunState } from "./types.ts"

const FAMILIES: readonly FormatFamily[] = ["openapi", "asyncapi", "protoapi", "graphapi", "arazzo", "json-schema"]

const familyOf = (family: string): FormatFamily => FAMILIES.find((known) => known === family) ?? "unknown"

/** A kind node above the visited one, as a model node (canonical properties are read on visited nodes only). */
const parentNode = (view: ParentView | undefined, family: FormatFamily): ModelNode | undefined => {
  if (view === undefined) return undefined
  const path = view.path
  return {
    kind: view.kind,
    canonical: view.labels,
    family,
    value: view.value,
    key: view.key,
    scope: null,
    path,
    pointer: () => pathToPointer(path),
    parent: (kind) => parentNode(view.parent(kind), family),
    get: () => undefined,
  }
}

/** The model node of a visit (valid during the visit only, as the view). */
export const modelNode = (node: NodeView): ModelNode => {
  const path = node.path
  const family = familyOf(node.family)
  return {
    kind: node.kind,
    canonical: node.labels,
    family,
    value: node.value,
    key: node.key,
    scope: node.scope,
    path,
    pointer: () => pathToPointer(path),
    parent: (kind) => parentNode(node.parent(kind), family),
    get: (property) => node.prop(property),
  }
}

const formatsByState = new WeakMap<RunState, ReadonlySet<Format>>()

/** The formats of the run's document (detected once per document, for checks limited by `formats`). */
const formatsOf = (ctx: RuleContext<RunState>): ReadonlySet<Format> => {
  let formats = formatsByState.get(ctx.state)
  if (formats === undefined) {
    const bundle = ctx.bundle
    // the entry as written, as the engine detects formats
    formats = bundle === undefined ? new Set<Format>() : detectFormats(bundle.data, ALL_FORMATS, bundle.source)
    formatsByState.set(ctx.state, formats)
  }
  return formats
}

/** The `$ref` as written at a path relative to the visit's path, read where the value is written. */
const writtenRefOf = (ctx: RuleContext<RunState>, node: NodeView, path: JsonPath): CheckEnv["writtenRef"] => {
  const bundle = ctx.bundle
  if (bundle === undefined) return undefined
  const written = node.writtenPath
  return (at) => bundle.writtenRef([...written, ...at.slice(path.length)])
}

/** The check environment of a visit. */
export const checkEnv = (node: NodeView, ctx: RuleContext<RunState>): CheckEnv => {
  const model = modelNode(node)
  ctx.state.root ??= ctx.bundle?.root ?? ctx.bundle?.data
  return {
    node: model,
    state: ctx.state,
    get formats() {
      return formatsOf(ctx)
    },
    writtenRef: writtenRefOf(ctx, node, model.path),
  }
}
