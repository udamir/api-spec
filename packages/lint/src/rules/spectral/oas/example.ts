// spectral-rulesets' `oasExample` as a kernel over `@api-spec/jv/examples`: examples and defaults validated against
// their schema, in place on the raw document when the schema is a node of it (one DocumentValidator per document and
// plan, shared with the example validator's `spectral` semantics), otherwise on Spectral's copies.

import type { FunctionContext, JsonPath } from "../../../core/index.ts"
import { oas2 } from "../../../model/index.ts"
import {
  oasExampleResults,
  scopeKey,
  type ExampleOptions,
  type OasExampleCall,
  type SpectralHost,
  type SpectralPlan,
} from "@api-spec/jv/internal"
import { checked, defineFunction } from "../define/define.ts"
import { planOf, spectralHost } from "./oas-schema.ts"

const OPTIONS = checked<ExampleOptions>({
  type: "object",
  properties: { oasVersion: { enum: [2, 3] }, schemaField: { type: "string" }, type: { enum: ["media", "schema"] } },
  additionalProperties: false,
})

/**
 * One call as the kernel reads it: the plan, the host and the formats are read from Spectral's context only when the
 * kernel needs them (sites without items need none), one object per call with the getters on the prototype.
 */
class Call implements OasExampleCall {
  readonly target: object
  readonly options: ExampleOptions
  private readonly context: FunctionContext

  constructor(target: object, options: ExampleOptions, context: FunctionContext) {
    this.target = target
    this.options = options
    this.context = context
  }

  get path(): JsonPath {
    return this.context.path
  }

  get plan(): SpectralPlan {
    return planOf(this.context)
  }

  get raw(): unknown {
    return this.context.documentInventory.unresolved
  }

  get resolved(): unknown {
    return this.context.documentInventory.resolved
  }

  get oas2(): boolean {
    return this.context.document.formats?.has(oas2) === true
  }

  get resolvedRule(): boolean {
    return this.context.rule.resolved
  }

  get host(): SpectralHost {
    return spectralHost(this.context)
  }
}

/**
 * Memoizable by `scopeKey`: the results depend on the target, the options, the document's formats and the scope, and
 * all start with `context.path` (Spectral's resolved tree repeats a shared schema's examples at every referencing
 * place; the target object of each repeat is the same node, in place or not).
 */
export const oasExample = defineFunction(
  { name: "oasExample", memoKey: scopeKey, input: checked<object>({ type: "object" }), options: OPTIONS },
  (target, options, context) => oasExampleResults(new Call(target, options, context)),
)
