// `document-schema`'s type-tree variant (design 14 §14.2 variants, chapter 15): the document's structure checked
// against Redocly's type tree of its version, as Redocly's `struct` checks it (Redocly CLI 2.87.0, MIT, see NOTICE).
// The Redocly profile reproduces `struct` (Redocly's types, messages and places, `x-webhooks` typed in OpenAPI 3.0);
// the native profile runs the type tree with `validator: type-tree` (fast-lint's messages, no `x-webhooks`, D-57)
// and checks that every schema `pattern` is a regular expression (chapter 15's pattern-syntax facet, option
// `patternSyntax`) and reports each `$ref` that loops without reaching a value (`document-schema-tree.ts`); the
// official JSON Schemas (`validator: json-schema`, the native default) are Spectral's implementation, which the
// catalog runs beside this rule (`SPECTRAL_VARIANTS`).

import { AspecLintError } from "../../../core/index.ts"
import { portRule, type NativeRuleImplementation, type NativeRuleRequest } from "./implementation.ts"
import type { Settings } from "./document-schema-check.ts"
import { documentSchemaTree } from "./document-schema-tree.ts"
import { REDOCLY_DOCS } from "./values.ts"

const NAME = "document-schema"
const FAMILIES = ["openapi", "asyncapi", "arazzo"] as const

const DEFAULTS: Readonly<Record<string, unknown>> = { validator: "json-schema", patternSyntax: true }

const invalid = (message: string): AspecLintError =>
  new AspecLintError("ruleset-invalid", `"${NAME}" options: ${message}`)

/** The settings of a request: Redocly's profile is `struct`; the native one follows the options. */
export const settingsOf = (request: NativeRuleRequest): Settings => {
  if (request.profile === "redocly") return { redocly: true, typeTree: true, patternSyntax: false }
  const options = { ...DEFAULTS, ...request.options }
  for (const key of Object.keys(options))
    if (key !== "validator" && key !== "patternSyntax") throw invalid(`"${key}" is not an option`)
  if (options["validator"] !== "json-schema" && options["validator"] !== "type-tree")
    throw invalid(`"validator" must be "json-schema" or "type-tree"`)
  if (typeof options["patternSyntax"] !== "boolean") throw invalid(`"patternSyntax" must be a boolean`)
  return { redocly: false, typeTree: options["validator"] === "type-tree", patternSyntax: options["patternSyntax"] }
}

const create = (request: NativeRuleRequest) =>
  portRule({
    name: NAME,
    families: FAMILIES,
    documentationUrl: `${REDOCLY_DOCS}/common/struct`,
    options: request.profile === "redocly" ? {} : { ...DEFAULTS, ...request.options },
    tree: documentSchemaTree(settingsOf(request), FAMILIES),
  })

export const documentSchema: NativeRuleImplementation = {
  profiles: ["native", "redocly"],
  families: FAMILIES,
  defaults: DEFAULTS,
  pins: {
    spectral: { validator: "json-schema" },
    redocly: { validator: "type-tree" },
    vacuum: { patternSyntax: true },
  },
  create,
}
