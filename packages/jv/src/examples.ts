/**
 * `@api-spec/jv/examples`: the example-validation engine. Example values of OpenAPI, AsyncAPI, Arazzo and GraphAPI
 * documents validated against their schemas, on one shared validator per document, memoized per source location.
 * Every behaviour in which Spectral, Redocly, Ajv and aspec lint's native rules differ is a parameter
 * (`ExampleParameters`); a vendor is a preset of them (`presets`), resolved per document version, and options override
 * any of them. No runtime dependency, no Node built-in. Frozen public API (semver).
 *
 * @packageDocumentation
 */

export type {
  DetailContext,
  DetailFormatter,
  ExampleItem,
  ExampleMetaValidation,
  ExampleParameters,
  ExampleMember,
  ExampleResult,
  ExampleSite,
  ExampleValidator,
  ExampleValidatorOptions,
  ExampleVersion,
  ItemMember,
  ItemRules,
  JsonPath,
  ResolvedExampleParameters,
  ResolvedItemRules,
  ResolvedWording,
  SchemaPosition,
  Scope,
  Segment,
  Semantics,
  SiteKind,
  Suggestion,
  Templates,
  Wording,
} from "./examples/types.ts"
export type { AjvError, DialectName } from "./types.ts"
export type { CoreParameters, MetaValidation } from "./parameters.ts"
export { presets } from "./examples/presets.ts"
export { resolveParameters } from "./examples/resolve.ts"
export { exampleValidator, validateExample, type ValidateExampleOptions } from "./examples/validator.ts"
export { exampleSites, schemaPositions } from "./examples/table-more.ts"
export { holdsExamples } from "./examples/items.ts"
