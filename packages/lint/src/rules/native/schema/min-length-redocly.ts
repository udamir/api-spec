// The Redocly profile of `required-string-property-missing-min-length`: Redocly CLI 2.87.0 keeps the `required` set
// of the schema it entered last (a top-level `Schema.enter` sets it, once per schema) and checks each property of a
// `properties` map against that set when the property is entered, so a property after a sibling whose subtree has
// its own `required` is checked against the sibling's set (MIT). The walk order stands in for Redocly's (document
// order instead of its type tree's property order); the rule visits every (value, kind, scope) node (`once: false`).

import {
  defineRule,
  getProp,
  isPlainObject,
  type JsonPath,
  type NativeRule,
  type NodeView,
  type RuleContext,
  type RuleDefinition,
} from "../../../core/index.ts"
import { portRule } from "./implementation.ts"
import { isRef, resolveRef } from "./resolve.ts"
import { documentOf } from "./tree-sites.ts"
import { REDOCLY_DOCS, truthy } from "./values.ts"

interface WalkState {
  /** The `required` names of the last entered schema that had them. */
  current: ReadonlySet<unknown>
  /** The last entered schema had no `required`. */
  skip: boolean
  /** `skip` as it was when the first property of a schema was entered (Redocly's `SchemaProperties.skip`). */
  readonly skipped: Map<unknown, boolean>
  readonly entered: WeakSet<object>
  /** The document, found at the first visit. */
  root?: unknown
}

const NAME = "required-string-property-missing-min-length"
const MESSAGE = "Property minLength is required."
const KINDS = ["oas:Schema", "oas:Reference"]

const initial = (): WalkState => ({ current: new Set(), skip: true, skipped: new Map(), entered: new WeakSet() })

/** `skip` for a property of the schema `parent` (Redocly's `SchemaProperties.skip`, fixed at its first property). */
const skipFor = (parent: unknown, state: WalkState): boolean => {
  let skip = state.skipped.get(parent)
  if (skip === undefined) {
    skip = state.skip
    state.skipped.set(parent, skip)
  }
  return skip
}

/**
 * Where the property's schema (a local `$ref` followed) is written when it is a string without `minLength` (`here`:
 * the property's own path, read only then), else undefined.
 */
const missingMinLength = (root: unknown, value: unknown, here: () => JsonPath): JsonPath | undefined => {
  const { value: schema, path } = resolveRef(root, value)
  if (!isPlainObject(schema) || schema["type"] !== "string" || truthy(schema["minLength"])) return undefined
  return isRef(value) ? path : here()
}

const enter = (node: { readonly kind: string; readonly value: unknown }, state: WalkState): void => {
  if (node.kind !== "oas:Schema" || !isPlainObject(node.value) || state.entered.has(node.value)) return
  state.entered.add(node.value)
  const required = node.value["required"]
  state.skip = !truthy(required)
  // `new Set(schema.required)`: a list, or the characters of a string
  if (Array.isArray(required)) state.current = new Set<unknown>(required)
  else if (typeof required === "string") state.current = new Set<unknown>(required)
}

/**
 * A property is a node whose container is the `properties` map of the schema above it (without reading its path); the
 * report's path is read only when it reports.
 */
const visit = (node: NodeView, ctx: RuleContext<WalkState>): void => {
  const state = ctx.state
  const parent = node.parent()
  if (parent?.kind === "oas:Schema" && getProp(parent.value, "properties") === node.container) {
    const root = (state.root ??= documentOf(node))
    if (!skipFor(parent.value, state) && state.current.has(node.key)) {
      const at = missingMinLength(root, node.value, () => node.path)
      if (at !== undefined) ctx.report({ message: MESSAGE, at, onKey: true })
    }
  }
  enter(node, state)
}

const tree: RuleDefinition<WalkState> = defineRule<WalkState>({
  id: NAME,
  severity: "warn",
  kinds: KINDS,
  once: false,
  create: initial,
  visit,
})

export const redoclyMinLength = (): NativeRule =>
  portRule({ name: NAME, families: ["openapi"], documentationUrl: `${REDOCLY_DOCS}/oas/${NAME}`, tree })
