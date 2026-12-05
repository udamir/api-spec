// The Redocly profile of `required-string-property-missing-min-length`: Redocly CLI 2.87.0 keeps the `required` set
// of the schema it entered last (a top-level `Schema.enter` sets it, once per schema) and checks each property of a
// `properties` map against that set when the property is entered, so a property after a sibling whose subtree has
// its own `required` is checked against the sibling's set (MIT). The crawl order of the model stands in for
// Redocly's walk order (document order instead of its type tree's property order).

import { isPlainObject, type ModelNode, type NativeRule, type NativeRuleContext } from "@aspec/lint-core"
import { nativeRule } from "./implementation.ts"
import { resolveRef } from "./resolve.ts"
import { dataOf, rootOf } from "./sites.ts"
import { REDOCLY_DOCS, truthy } from "./values.ts"

interface WalkState {
  /** The `required` names of the last entered schema that had them. */
  current: ReadonlySet<unknown>
  /** The last entered schema had no `required`. */
  skip: boolean
  /** `skip` as it was when the first property of a schema was entered (Redocly's `SchemaProperties.skip`). */
  readonly skipped: Map<unknown, boolean>
  readonly entered: WeakSet<object>
}

const isProperty = (node: ModelNode, parent: ModelNode | undefined): parent is ModelNode =>
  parent !== undefined && parent.kind === "oas:Schema" && node.path.at(-2) === "properties"

const checkProperty = (node: ModelNode, parent: ModelNode, context: NativeRuleContext, state: WalkState): void => {
  let skip = state.skipped.get(parent.value)
  if (skip === undefined) {
    skip = state.skip
    state.skipped.set(parent.value, skip)
  }
  const key = node.path.at(-1)
  const target = resolveRef(dataOf(context), node.value, node.path)
  const { value: schema, path } = target
  if (skip || !state.current.has(key) || path === undefined || !isPlainObject(schema)) return
  if (schema["type"] !== "string" || truthy(schema["minLength"])) return
  context.report({ message: "Property minLength is required.", at: rootOf(node), path, onKey: true })
}

const enter = (node: ModelNode, state: WalkState): void => {
  if (node.kind !== "oas:Schema" || !isPlainObject(node.value) || state.entered.has(node.value)) return
  state.entered.add(node.value)
  const required = node.value["required"]
  state.skip = !truthy(required)
  // `new Set(schema.required)`: a list, or the characters of a string
  if (Array.isArray(required)) state.current = new Set<unknown>(required)
  else if (typeof required === "string") state.current = new Set<unknown>(required)
}

export const redoclyMinLength = (): NativeRule<WalkState> =>
  nativeRule<WalkState>({
    name: "required-string-property-missing-min-length",
    on: ["oas:Schema", "oas:Reference"],
    families: ["openapi"],
    documentationUrl: `${REDOCLY_DOCS}/oas/required-string-property-missing-min-length`,
    create: () => ({ current: new Set(), skip: true, skipped: new Map(), entered: new WeakSet() }),
    check(node, context, state) {
      const parent = node.parent()
      if (isProperty(node, parent)) checkProperty(node, parent, context, state)
      enter(node, state)
    },
  })
