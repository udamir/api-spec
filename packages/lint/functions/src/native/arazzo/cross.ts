// The cross-format rules on Arazzo descriptions (Redocly CLI 2.87.0 runs its common rules on Arazzo's JSON Schemas and
// descriptions): the schema rules of the `schema` group and `no-unsafe-markdown` of the `meta` group, retargeted from
// OpenAPI and AsyncAPI kinds to the Arazzo kinds of the model. Their checks are unchanged; Redocly's `x-webhooks` vendor
// facet is OpenAPI's and has no Arazzo counterpart.

import type { NativeRule } from "@aspec/lint-core"
import { noUnsafeMarkdown } from "../meta/markdown.ts"
import { duplicatedEntryInEnum, typedEnum } from "../schema/enum.ts"
import type { NativeRuleImplementation } from "../schema/implementation.ts"
import { noMixedNumberRangeConstraints, noSchemaTypeMismatch } from "../schema/keywords.ts"
import { noRequiredSchemaPropertiesUndefined } from "../schema/required.ts"
import type { NativeRuleImplementation as Shared, NativeRuleRequest } from "../types.ts"
import { FAMILIES } from "./support.ts"

/** Every object kind of the Arazzo model (Redocly's `any` visitor of `no-unsafe-markdown`). */
const OBJECT_KINDS = [
  "Document",
  "Info",
  "SourceDescription",
  "Workflow",
  "Step",
  "Parameter",
  "ActionParameter",
  "ReusableObject",
  "SuccessAction",
  "FailureAction",
  "Criterion",
  "RequestBody",
  "Replacement",
  "Selector",
  "Components",
  "Schema",
].map((kind) => `arazzo:${kind}`)

/**
 * A rule on Arazzo kinds: its tree-rule port retargeted the same way when the port targets a list of kinds (its
 * visitor is then as kind-agnostic as `check`), else left out (the tree engine adapts `check`).
 */
const retargeted = (rule: NativeRule, kinds: readonly string[]): NativeRule => {
  const { tree, ...rest } = rule
  const moved = { ...rest, on: kinds, families: FAMILIES }
  return tree !== undefined && Array.isArray(tree.kinds) ? { ...moved, tree: { ...tree, kinds } } : moved
}

/** The implementation with the IR rule of another implementation on Arazzo kinds. */
const onArazzo = (source: Shared, kinds: readonly string[]): NativeRuleImplementation => ({
  profiles: source.profiles,
  defaults: source.defaults,
  pins: source.pins,
  families: FAMILIES,
  create: (request: NativeRuleRequest): NativeRule => {
    const facets = request.facets.filter((facet) => facet === null || !facet.startsWith("x-webhooks"))
    return retargeted(source.create({ ...request, facets }), kinds)
  },
})

const SCHEMAS = ["arazzo:Schema"]

export const arazzoCrossRules: Readonly<Record<string, NativeRuleImplementation>> = {
  "typed-enum": onArazzo(typedEnum, SCHEMAS),
  "duplicated-entry-in-enum": onArazzo(duplicatedEntryInEnum, SCHEMAS),
  "no-schema-type-mismatch": onArazzo(noSchemaTypeMismatch, SCHEMAS),
  "no-required-schema-properties-undefined": onArazzo(noRequiredSchemaPropertiesUndefined, SCHEMAS),
  "no-mixed-number-range-constraints": onArazzo(noMixedNumberRangeConstraints, SCHEMAS),
  "no-unsafe-markdown": onArazzo(noUnsafeMarkdown, OBJECT_KINDS),
}
