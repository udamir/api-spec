// Type tests of `@aspec/jv`, `@aspec/jv/examples` and the unsupported `@aspec/jv/internal`.

import { expectTypeOf } from "expect-type"
import {
  DocumentValidator,
  SchemaValidator,
  betterAjvErrors,
  equal,
  type AjvError,
  type BetterError,
  type CheckOptions,
  type CheckResult,
  type CompileIssue,
  type PreparedSchema,
  type SchemaNode,
  type SchemaResult,
  type Scope,
  type Segment,
} from "@aspec/jv"
import {
  exampleSites,
  exampleValidator,
  holdsExamples,
  schemaPositions,
  validateExample,
  type ExampleItem,
  type ExampleResult,
  type ExampleSite,
  type JsonPath,
  type SchemaPosition,
  type Scope as ExampleScope,
  type Semantics,
} from "@aspec/jv/examples"
import { oasExampleResults, schemaResults, standaloneHost, type SpectralHost } from "@aspec/jv/internal"
// @ts-expect-error the Spectral-kernel helpers are not part of `@aspec/jv`
import { issueResults } from "@aspec/jv"
// @ts-expect-error nor of `@aspec/jv/examples`
import { oasSchemaResults } from "@aspec/jv/examples"
// @ts-expect-error dialect detection is not public (it is in `@aspec/jv/internal`)
import { detectDialect } from "@aspec/jv"

// `@aspec/jv`: standalone schemas
const validator = new SchemaValidator()
expectTypeOf(validator.check({ type: "string" }, 1)).toEqualTypeOf<CheckResult>()
expectTypeOf(validator.results(1, [], { schema: { type: "string" } })).toEqualTypeOf<SchemaResult[]>()
expectTypeOf(validator.prepare({ type: "string" })).toEqualTypeOf<PreparedSchema>()
expectTypeOf<CheckResult>().toEqualTypeOf<AjvError[] | CompileIssue | "skip" | null>()
expectTypeOf(betterAjvErrors([], ["body"], {})).toEqualTypeOf<BetterError[]>()
expectTypeOf(equal).toEqualTypeOf<(a: unknown, b: unknown) => boolean>()
expectTypeOf<Segment>().toEqualTypeOf<string | number>()
expectTypeOf<SchemaResult["path"]>().toEqualTypeOf<Segment[]>()

// `@aspec/jv`: the schemas of a document
const document = new DocumentValidator({ openapi: "3.1.0" }, { dialect: "draft2020-12" })
const node = document.nodeAt("/components/schemas/Pet")
expectTypeOf(node).toEqualTypeOf<SchemaNode | undefined>()
if (node !== undefined) {
  expectTypeOf(document.check(node, {})).toEqualTypeOf<CheckResult>()
  expectTypeOf(document.check(node, {}, { scope: "request", allErrors: true })).toEqualTypeOf<CheckResult>()
  expectTypeOf(document.results(node, {}, ["example"], { scope: null })).toEqualTypeOf<SchemaResult[]>()
}

// `Scope`: the API side, `null` for neither; one type in both entries
expectTypeOf<Scope>().toEqualTypeOf<"request" | "response" | null>()
expectTypeOf<ExampleScope>().toEqualTypeOf<Scope>()
expectTypeOf<CheckOptions["scope"]>().toEqualTypeOf<Scope | undefined>()

// `@aspec/jv/examples`
expectTypeOf<Semantics>().toEqualTypeOf<"native" | "redocly" | "spectral">()
const examples = exampleValidator({ openapi: "3.1.0" }, { semantics: "native", version: "oas3_1" })
expectTypeOf(examples.validateSite("oas:MediaType", {}, [], "request")).toEqualTypeOf<readonly ExampleResult[]>()
expectTypeOf(examples.validateSite("oas:Schema", {}, [], null)).toEqualTypeOf<readonly ExampleResult[]>()
expectTypeOf(examples.itemsAt("oas:Schema", {}, [], null)).toEqualTypeOf<readonly ExampleItem[]>()
expectTypeOf(validateExample({}, "#/components/schemas/Pet", 1, { semantics: "spectral", version: "oas3_0" })).toEqualTypeOf<
  readonly ExampleResult[]
>()
expectTypeOf(exampleSites({}, "oas3_1")).toEqualTypeOf<readonly ExampleSite[]>()
expectTypeOf(schemaPositions({}, "async2")).toEqualTypeOf<readonly SchemaPosition[]>()
expectTypeOf(holdsExamples("oas:Parameter", {})).toEqualTypeOf<boolean>()
expectTypeOf<JsonPath>().toEqualTypeOf<readonly Segment[]>()
expectTypeOf<ExampleSite["scope"]>().toEqualTypeOf<Scope>()

// `@aspec/jv/internal` (no compatibility guarantee): reachable, typed
expectTypeOf(schemaResults([], [], 1)).toEqualTypeOf<SchemaResult[]>()
expectTypeOf(standaloneHost()).toEqualTypeOf<SpectralHost>()
expectTypeOf(oasExampleResults).returns.toEqualTypeOf<SchemaResult[] | undefined>()

// @ts-expect-error an unknown semantics
exampleValidator({}, { semantics: "ajv", version: "oas3_1" })
// @ts-expect-error an unknown dialect
new DocumentValidator({}, { dialect: "draft3" })
// @ts-expect-error jv's former "none" scope is `null`
examples.validateSite("oas:Schema", {}, [], "none")

// Opaque handles: no members, not constructible, not satisfied by a plain object.
declare const handle: SchemaNode
declare const prepared: PreparedSchema
// @ts-expect-error a schema node exposes no members
void handle.raw
// @ts-expect-error a prepared schema exposes no members
void prepared.errors(1, true)
// @ts-expect-error a schema node cannot be constructed (a type-only export with a private constructor)
new SchemaNode(0, {})
// @ts-expect-error a prepared schema cannot be constructed
new PreparedSchema()
// @ts-expect-error a plain object is not a schema node
document.check({}, {})
// @ts-expect-error `compiler` of a document validator is internal
void document.compiler
// @ts-expect-error `resources` of a document validator is internal
void document.resources
