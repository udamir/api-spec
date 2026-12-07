// `@api-spec/lint-kinds`: the kind trees (design chapter 16 §16.3, "structure trees" there) of OpenAPI 2.0–3.2,
// AsyncAPI 2.0–3.1, Arazzo 1.0–1.1, ProtoAPI 0.x (emitted from the kind-tree builders, which the model crawls too) and
// GraphAPI (written by hand); canonical properties; the provider contract for third-party formats. Internal to
// `@api-spec/lint` except the provider contract, which `@api-spec/lint/kinds` re-exports. Depends on no other lint package.

export type * from "./types.ts"
export type * from "./internal-types.ts"
export { BUILTIN_REVISION, builtinTree, graphapiKinds, kindsOf } from "./catalog.ts"
export { BUILTIN_TREES, kindRuleFor, type BuiltinTree } from "./builders.ts"
export { emitKinds } from "./emit.ts"
export { clearKinds, defineKinds, registerKinds, registeredTree } from "./registry.ts"
export { childPosition, positionAt, settlePosition } from "./position.ts"
export { toCrawlRules, type CrawlChild, type CrawlRules, type CrawlRulesContext } from "./crawl-rules.ts"
export { canonicalProperty } from "./canonical.ts"
export { packageVersion, protoFieldType, schemaType, type CanonicalType } from "./properties.ts"
export {
  extend,
  KIND_PREFIX,
  KindRule,
  listOf,
  mapOf,
  referenceKind,
  rule,
  SCOPE_OP,
  variant,
  type CanonicalKind,
  type FormatFamily,
  type RuleSpec,
  type ScopeCode,
  type Selector,
} from "./rules.ts"
export { isJsonSchemaFormat } from "./tree-asyncapi.ts"
export { openapi2Tree, openapi3Tree } from "./tree-openapi.ts"
