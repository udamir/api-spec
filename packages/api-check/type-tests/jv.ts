// Type tests of `@aspec/jv` and `@aspec/jv/examples`.

import { expectTypeOf } from "expect-type"
import { DocumentValidator, SchemaValidator, type AjvError, type CheckResult, type SchemaResult } from "@aspec/jv"
import { exampleValidator, validateExample, type ExampleResult, type Semantics } from "@aspec/jv/examples"

const validator = new SchemaValidator()
expectTypeOf(validator.check({ type: "string" }, 1)).toEqualTypeOf<CheckResult>()
expectTypeOf(validator.results(1, [], { schema: { type: "string" } })).toEqualTypeOf<SchemaResult[]>()
const prepared = validator.prepare({ type: "string" })
expectTypeOf(prepared.errors(1, true)).toExtend<AjvError[] | object | null>()

const document = new DocumentValidator({ openapi: "3.1.0" }, { dialect: "draft2020-12" })
const node = document.nodeAt("/components/schemas/Pet")
if (node !== undefined) expectTypeOf(document.check(node, {})).toEqualTypeOf<CheckResult>()

expectTypeOf<Semantics>().toEqualTypeOf<"native" | "redocly" | "spectral">()
const examples = exampleValidator({ openapi: "3.1.0" }, { semantics: "native", version: "oas3_1" })
expectTypeOf(examples.validateSite("oas:MediaType", {}, [], "request")).toEqualTypeOf<readonly ExampleResult[]>()
expectTypeOf(validateExample({}, "#/components/schemas/Pet", 1, { semantics: "spectral", version: "oas3_0" })).toEqualTypeOf<
  readonly ExampleResult[]
>()

// @ts-expect-error an unknown semantics
exampleValidator({}, { semantics: "ajv", version: "oas3_1" })
// @ts-expect-error an unknown dialect
new DocumentValidator({}, { dialect: "draft3" })
