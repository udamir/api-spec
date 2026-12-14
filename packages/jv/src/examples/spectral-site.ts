// The example validator's `spectral` semantics on OpenAPI documents with open objects: each site validated as Spectral
// 6.17.1's `oasExample` validates it (spectral-example.ts), on the document validator of the version's plan. Written
// from the observed output of Spectral and the tests.

import { isObject, isObjectLike, type JsonObject } from "../base.ts"
import { extractDraftVersion } from "../dialect.ts"
import type { DialectName } from "../types.ts"
import { spectralOutcome, type Checker, type CheckerSetup } from "./checkers.ts"
import { isRef, resolveRef } from "./json.ts"
import { documentValidator, validateItems, type Setup } from "./spectral-example.ts"
import type { SpectralPlan } from "./spectral-schema.ts"
import type { ExampleItem, ExampleResult } from "./types.ts"

const EMPTY: JsonObject = {}

/** OpenAPI 3.1 and 3.2: the dialect `jsonSchemaDialect` names, else 2020-12. */
const declaredDialect = (root: unknown): Exclude<DialectName, "auto"> => {
  const uri = isObject(root) ? root["jsonSchemaDialect"] : undefined
  const name = typeof uri === "string" ? extractDraftVersion(uri) : null
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- extractDraftVersion names only these dialects
  return name === null ? "draft2020-12" : (name as Exclude<DialectName, "auto">)
}

/** How oasSchema validates the document's version (the linter's `planOf` for the document's formats). */
export const planFor = ({ root, version }: CheckerSetup): Setup & { readonly plan: SpectralPlan } => {
  const raw = isObjectLike(root) ? root : EMPTY
  if (version !== "oas3_1" && version !== "oas3_2")
    return { raw, dialect: "draft4", plan: { dialect: "draft4", nullable: true, oas2: version === "oas2" } }
  const dialect = declaredDialect(root)
  return { raw, dialect, plan: { dialect, nullable: false, oas2: false } }
}

/** A `$ref` example value is validated as its target (Spectral's resolved document). */
const resolvedValue = (root: unknown, value: unknown): unknown => (isRef(value) ? resolveRef(root, value).value : value)

/** The checker of single items: each is a call of its own, so it is checked with the meta-schema. */
export const spectralOasChecker = (setup: CheckerSetup): Checker => {
  const validator = documentValidator(planFor(setup), true)
  return {
    validator,
    valueOf: (item) => resolvedValue(setup.root, item.value),
    outcome: (item, node, value) => spectralOutcome(validator, item, node, value),
  }
}

/**
 * The results of one site's items, validated as one `oasExample` call validates them: a site's items share the schema
 * and the scope of the first; a schema the document does not have gives nothing.
 */
export const spectralSite = (setup: CheckerSetup, items: readonly ExampleItem[]): ExampleResult[] => {
  const head = items[0]
  if (head === undefined) return []
  const plan = planFor(setup)
  const validator = documentValidator(plan, true)
  const node = validator.nodeAt(head.schema)
  if (node === undefined) return []
  const values = items.map((item) => ({ value: resolvedValue(setup.root, item.value), path: [...item.at] }))
  const first = { validator, node, pointer: head.schema }
  return validateItems({ items: values, scope: head.scope }, plan, first).map(({ path, message }) => ({
    path,
    message,
    onKey: false,
    kind: "invalid",
  }))
}
