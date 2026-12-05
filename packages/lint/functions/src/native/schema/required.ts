// `no-required-schema-properties-undefined`: Redocly's rule of the same name (Redocly CLI 2.87.0, MIT; ported in
// the design 13 PoC): every name in `required` is a property of the schema, of its `allOf` branches, of every
// `anyOf`/`oneOf` branch, or of the composition root the schema is a branch of.

import {
  isPlainObject,
  type JsonObject,
  type ModelNode,
  type NativeRule,
  type NativeRuleContext,
} from "@aspec/lint-core"
import { hasVendorFacet, noOptions, type NativeRuleImplementation, PLAIN } from "./implementation.ts"
import { isComposedRef, isRef, resolveRef } from "./resolve.ts"
import { dataOf, siteRule, type Site, type SiteState } from "./sites.ts"
import { REDOCLY_DOCS } from "./values.ts"
import { notDefined } from "../messages.ts"

const FAMILIES = ["openapi", "asyncapi"] as const

const nonEmpty = (value: unknown): value is readonly unknown[] => Array.isArray(value) && value.length > 0

const definesProperty = (root: unknown, schema: JsonObject, name: string, visited: Set<unknown>): boolean => {
  const properties = schema["properties"]
  if (isPlainObject(properties) && Object.hasOwn(properties, name) && properties[name] !== undefined) return true
  const allOf = schema["allOf"]
  if (Array.isArray(allOf) && allOf.some((branch: unknown) => hasProperty(root, branch, name, visited))) return true
  for (const keyword of ["anyOf", "oneOf"]) {
    const branches = schema[keyword]
    if (nonEmpty(branches) && branches.every((branch) => hasProperty(root, branch, name, new Set(visited)))) return true
  }
  return false
}

/** Redocly's `schemaHasProperty` over the bundle (composed references contribute their sibling keywords). */
export const hasProperty = (
  root: unknown,
  schemaOrRef: unknown,
  name: string,
  visited = new Set<unknown>(),
): boolean => {
  if (isRef(schemaOrRef) && definesProperty(root, schemaOrRef, name, visited)) return true
  const { value, chain } = resolveRef(root, schemaOrRef)
  if (!isPlainObject(value)) return false
  if (!visited.has(value)) {
    visited.add(value)
    if (definesProperty(root, value, name, visited)) return true
  }
  for (const hop of chain) {
    if (visited.has(hop)) continue
    visited.add(hop)
    if (definesProperty(root, hop, name, visited)) return true
  }
  return false
}

/** The schema ancestors of a node, nearest first, through reference nodes (Redocly's stack of entered schemas). */
const schemaParents = (node: ModelNode): ModelNode[] => {
  const parents: ModelNode[] = []
  for (let current = node.parent(); current !== undefined; current = current.parent()) {
    if (current.kind.endsWith(":Schema")) parents.push(current)
    else if (!current.kind.endsWith(":Reference")) break
  }
  return parents
}

const COMPOSITIONS = ["allOf", "anyOf", "oneOf"] as const

const isCompositionChild = (root: unknown, parent: unknown, child: unknown): boolean =>
  isPlainObject(parent) &&
  COMPOSITIONS.some((keyword) => {
    const branches = parent[keyword]
    return Array.isArray(branches) && branches.some((branch: unknown) => resolveRef(root, branch).value === child)
  })

/** Redocly's `findCompositionRoot`: the outermost schema of the chain of compositions the schema is a branch of. */
const compositionRoot = (root: unknown, node: ModelNode): unknown => {
  let found: unknown
  let child: unknown = node.value
  for (const parent of schemaParents(node)) {
    if (!isCompositionChild(root, parent.value, child)) break
    found = parent.value
    child = parent.value
  }
  return found
}

const checkRequired = (site: Site, context: NativeRuleContext, redocly: boolean): void => {
  const required = site.value["required"]
  if (!nonEmpty(required)) return
  const root = dataOf(context)
  // a composed reference is validated on its own (Redocly's `ref` visitor), without a composition root
  const outer = isComposedRef(site.value) ? undefined : compositionRoot(root, site.node)
  required.forEach((name, index) => {
    const text = String(name)
    if (hasProperty(root, site.value, text) || (outer !== undefined && hasProperty(root, outer, text))) return
    site.report(
      ["required", index],
      redocly ? `Required property '${text}' is not defined.` : notDefined("Required property", text),
    )
  })
}

export const noRequiredSchemaPropertiesUndefined: NativeRuleImplementation = {
  ...PLAIN,
  families: FAMILIES,
  create: (request): NativeRule<SiteState> => {
    noOptions("no-required-schema-properties-undefined", request.options)
    return siteRule({
      name: "no-required-schema-properties-undefined",
      kinds: ["oas:Schema", "asyncapi:Schema"],
      families: FAMILIES,
      documentationUrl: `${REDOCLY_DOCS}/common/no-required-schema-properties-undefined`,
      xWebhooks: hasVendorFacet(request, "x-webhooks"),
      check: (site, context) => checkRequired(site, context, request.profile === "redocly"),
    })
  },
}
