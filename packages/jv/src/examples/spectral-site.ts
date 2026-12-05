// Spectral's semantics on an OpenAPI bundle for the example validator: the plan of the version (draft 4 with
// `nullable` for 2.0 and 3.0, the declared `jsonSchemaDialect` of 3.1+), the document's shared validator of the
// `oasExample` kernel, and a whole site validated as `oasExample` validates it (one schema compile for its items).

import { isObject, type JsonObject } from "../base.ts"
import { extractDraftVersion } from "../dialect.ts"
import type { DialectName } from "../types.ts"
import { spectralOutcome, type Checker, type CheckerSetup } from "./checkers.ts"
import { isRef, resolveRef } from "./json.ts"
import { documentValidator, validateItems, type Setup } from "./spectral-example.ts"
import type { SpectralPlan } from "./spectral-schema.ts"
import type { ExampleItem, ExampleResult } from "./types.ts"

const DIALECTS: ReadonlySet<string> = new Set(["draft4", "draft6", "draft7", "draft2019-09", "draft2020-12"])

const isDialect = (name: string | null): name is Exclude<DialectName, "auto"> => name !== null && DIALECTS.has(name)

/** The dialect a 3.1+ document declares (`jsonSchemaDialect`), else 2020-12. */
const declaredDialect = (root: JsonObject): Exclude<DialectName, "auto"> => {
  const uri = root["jsonSchemaDialect"]
  const name = typeof uri === "string" ? extractDraftVersion(uri) : null
  return isDialect(name) ? name : "draft2020-12"
}

/** oasSchema's plan for a version of OpenAPI. */
export const planFor = (setup: CheckerSetup): Setup & { readonly plan: SpectralPlan } => {
  const raw = isObject(setup.root) ? setup.root : {}
  if (setup.version === "oas3_1" || setup.version === "oas3_2") {
    const dialect = declaredDialect(raw)
    return { raw, dialect, plan: { dialect, nullable: false, oas2: false } }
  }
  const oas2 = setup.version === "oas2"
  return { raw, dialect: "draft4", plan: { dialect: "draft4", nullable: true, oas2 } }
}

const valueOf = (setup: CheckerSetup, item: ExampleItem): unknown =>
  isRef(item.value) ? resolveRef(setup.root, item.value).value : item.value

/** The checker of `oasExample`'s in-place validation (the validator the Spectral kernel shares). */
export const spectralOasChecker = (setup: CheckerSetup): Checker => {
  const validator = documentValidator(planFor(setup), true)
  return {
    validator,
    valueOf: (item) => valueOf(setup, item),
    outcome: (item, node, value) => spectralOutcome(validator, item, node, value),
  }
}

/** A site's items as `oasExample` validates them: one schema, its compile issue reported once. */
export const spectralSite = (setup: CheckerSetup, items: readonly ExampleItem[]): ExampleResult[] => {
  const plan = planFor(setup)
  const validator = documentValidator(plan, true)
  const first = items[0]
  const node = first === undefined ? undefined : validator.nodeAt(first.schema)
  if (first === undefined || node === undefined) return []
  const site = { items: items.map((item) => ({ value: valueOf(setup, item), path: [...item.at] })), scope: first.scope }
  return validateItems(site, plan, { validator, node, pointer: first.schema }).map((result) => ({
    path: result.path,
    message: result.message,
    onKey: false,
    kind: "invalid",
  }))
}
