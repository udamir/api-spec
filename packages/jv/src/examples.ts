// `@aspec/jv/examples`: the example-validation engine. Example values of OpenAPI, AsyncAPI, Arazzo and GraphAPI
// documents validated against their schemas with Spectral's, Redocly's or aspec lint's native semantics, on one shared
// validator per document, memoized per source location. No runtime dependency, no Node built-in.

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

// The kernels of Spectral's example functions, for a Spectral rule host (aspec lint's `oasExample`, `oasSchema` and
// AsyncAPI functions): the same code the `spectral` semantics runs, called with Spectral's context.
export { oasExampleResults, type OasExampleCall } from "./examples/spectral-example.ts"
export { scopeKey, type ExampleOptions } from "./examples/spectral-items.ts"
export {
  oasSchemaResults,
  standaloneHost,
  type OasSchemaCall,
  type SpectralHost,
  type SpectralPlan,
} from "./examples/spectral-schema.ts"
export {
  messageExampleResults,
  payloadExampleResults,
  schemaExampleResults,
  type SchemaFragment,
} from "./examples/spectral-asyncapi.ts"
// Redocly's wording of one Ajv error (its `schema` assertion words errors as its example rules do).
export { redoclyProblem, type ExampleProblem } from "./examples/redocly-errors.ts"
