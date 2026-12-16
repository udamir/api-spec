// Type tests of `@api-spec/jv` and `@api-spec/jv/examples`.

import { expectTypeOf } from "expect-type"
import {
  DocumentValidator,
  SchemaValidator,
  describeErrors,
  equal,
  plainResults,
  presets as corePresets,
  rawSchema,
  rewriteNullable,
  schemaResults,
  type ValidationError,
  type ErrorDescription,
  type CheckOptions,
  type CheckResult,
  type CompileIssue,
  type CoreParameters,
  type MetaValidation,
  type PreparedSchema,
  type SchemaNode,
  type SchemaResult,
  type Scope,
  type Segment,
} from "@api-spec/jv"
import {
  exampleSites,
  exampleValidator,
  holdsExamples,
  presets,
  resolveParameters,
  schemaPositions,
  validateExample,
  type ExampleItem,
  type ExampleParameters,
  type ResolvedExampleParameters,
  type ExampleResult,
  type ExampleSite,
  type JsonPath,
  type SchemaPosition,
  type Scope as ExampleScope,
  type Semantics,
  problemFormatter,
  type ExampleProblem,
} from "@api-spec/jv/examples"
// @ts-expect-error compile issues as results are not public
import { issueResults } from "@api-spec/jv"
// @ts-expect-error the result helpers are in `@api-spec/jv`, not in `@api-spec/jv/examples`
import { schemaResults as examplesSchemaResults } from "@api-spec/jv/examples"
// @ts-expect-error there is no internal entry
import { oasExampleResults } from "@api-spec/jv/internal"
// @ts-expect-error dialect detection is not public
import { detectDialect } from "@api-spec/jv"

// `@api-spec/jv`: standalone schemas
const validator = new SchemaValidator()
expectTypeOf(validator.check({ type: "string" }, 1)).toEqualTypeOf<CheckResult>()
expectTypeOf(validator.results(1, [], { schema: { type: "string" } })).toEqualTypeOf<SchemaResult[]>()
expectTypeOf(validator.prepare({ type: "string" })).toEqualTypeOf<PreparedSchema>()
expectTypeOf<CheckResult>().toEqualTypeOf<ValidationError[] | CompileIssue | "skip" | null>()
expectTypeOf(describeErrors([], ["body"], {})).toEqualTypeOf<ErrorDescription[]>()
expectTypeOf(equal).toEqualTypeOf<(a: unknown, b: unknown) => boolean>()
expectTypeOf<Segment>().toEqualTypeOf<string | number>()
expectTypeOf<SchemaResult["path"]>().toEqualTypeOf<Segment[]>()

// `@api-spec/jv`: the schemas of a document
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

// `@api-spec/jv/examples`
expectTypeOf<Semantics>().toEqualTypeOf<"ajv" | "native" | "redocly" | "spectral">()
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

// Parameters and presets: a preset spreads into the options; the example presets resolve per version
expectTypeOf<MetaValidation>().toEqualTypeOf<"off" | "first" | "every">()
expectTypeOf(corePresets.ajv).toMatchTypeOf<CoreParameters>()
new SchemaValidator({ ...corePresets.ajv, unicodeRegExp: false })
new DocumentValidator({}, { ...corePresets.spectral, dialect: "draft2020-12", metaValidation: "off" })
expectTypeOf(presets.native("oas3_1")).toEqualTypeOf<ResolvedExampleParameters>()
expectTypeOf(presets.native("oas3_1")).toMatchTypeOf<ExampleParameters>()
expectTypeOf(resolveParameters({ version: "oas3_0", parameters: presets.redocly("oas3_0") })).toEqualTypeOf<
  ResolvedExampleParameters
>()
exampleValidator({}, { version: "oas3_1", wording: { detail: (error) => error.keyword }, items: { "oas:Schema": null } })
// @ts-expect-error metaValidation is an enum
new SchemaValidator({ metaValidation: true })
// @ts-expect-error refSiblings is an enum
new DocumentValidator({}, { refSiblings: true })

// Lint results of validation errors, the schema object behind a node, one error as an example problem
expectTypeOf(schemaResults([], [], 1)).toEqualTypeOf<SchemaResult[]>()
expectTypeOf(plainResults([], ["body"], 1)).toEqualTypeOf<SchemaResult[]>()
expectTypeOf(rewriteNullable({}, [])).toEqualTypeOf<void>()
expectTypeOf(rawSchema).returns.toEqualTypeOf<unknown>()
expectTypeOf(problemFormatter(presets.redocly("oas3_1").wording)({} as ValidationError)).toEqualTypeOf<ExampleProblem>()

// @ts-expect-error an unknown semantics
exampleValidator({}, { semantics: "vacuum", version: "oas3_1" })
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
