/**
 * `@api-spec/jv/examples`: the example-validation engine. Example values of OpenAPI, AsyncAPI, Arazzo and GraphAPI
 * documents validated against their schemas with Spectral's, Redocly's or aspec lint's native semantics, on one shared
 * validator per document, memoized per source location. No runtime dependency, no Node built-in. Frozen public API
 * (semver).
 *
 * @packageDocumentation
 */

export type {
  ExampleItem,
  ExampleMember,
  ExampleResult,
  ExampleSite,
  ExampleValidator,
  ExampleValidatorOptions,
  ExampleVersion,
  JsonPath,
  SchemaPosition,
  Scope,
  Segment,
  Semantics,
  SiteKind,
  Suggestion,
} from "./examples/types.ts"
export { exampleValidator, validateExample, type ValidateExampleOptions } from "./examples/validator.ts"
export { exampleSites, schemaPositions } from "./examples/table-more.ts"
export { holdsExamples } from "./examples/items.ts"
