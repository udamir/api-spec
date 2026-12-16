// The validation visitor's host (design chapter 16 §16.2.5, stage T1): `ctx.examples(options)` hands a tree rule the
// document's example validator of `@api-spec/jv/examples`, one per (document, semantics, version, closed), shared by every
// rule of the run (and by the v1 example rules on the same document). The validator memoizes per source location: an
// example value reached from several sites (a component example behind many `$ref`s) is validated once per schema
// node and scope, and its results are placed at each site.
//
// The views that close objects (native `closed`) read every schema position of the document. The
// tree engine gives them the schema nodes of its walk, the same (path, value) list in the same order as the model's
// `nodes("oas:Schema")` and `nodes("asyncapi:Schema")` (`check-walk`): a walk of the document with one collector rule,
// run on the first request only, so a validator built during the main walk still sees every position.

import {
  exampleValidator,
  resolveParameters,
  type ExampleValidator,
  type ExampleVersion,
  type SchemaPosition,
  type Semantics,
} from "@api-spec/jv/examples"
import { defineRule, type ExamplesOptions, type RuleDefinition } from "../../core/index.ts"

/** The example version of a kind tree's catalog version (none for ProtoAPI and third-party formats). */
const VERSIONS: ReadonlyMap<string, ExampleVersion> = new Map<string, ExampleVersion>([
  ["oas2", "oas2"],
  ["oas3_0", "oas3_0"],
  ["oas3_1", "oas3_1"],
  ["oas3_2", "oas3_2"],
  ["async2", "async2"],
  ["async3", "async3"],
  ["arazzo1", "arazzo1"],
  ["graphapi", "graphapi1"],
])

export const exampleVersionOf = (version: string): ExampleVersion | undefined => VERSIONS.get(version)

/** The kinds whose nodes are the schema positions of a document. */
const SCHEMA_KINDS = ["oas:Schema", "asyncapi:Schema", "arazzo:Schema"]

/** Collects the schema nodes of a walk: every (value, kind, scope) visit, in walk order. */
export const SCHEMA_POSITIONS: RuleDefinition<SchemaPosition[]> = defineRule<SchemaPosition[]>({
  id: "schema-positions",
  severity: "hint",
  kinds: SCHEMA_KINDS,
  once: false,
  create: () => [],
  visit: (node, ctx) => {
    ctx.state.push({ path: node.path, value: node.value })
  },
})

/** A validator of a document without examples (no version): no items, no results. */
const none = (semantics: Semantics, version: ExampleVersion): ExampleValidator => ({
  semantics,
  parameters: resolveParameters({ semantics, version }),
  version,
  itemsAt: () => [],
  validate: () => [],
  validateSite: () => [],
})

/** What a run gives its example validators. */
export interface ExamplesHost {
  /** The data walked (the bundle, or the resolved tree). */
  readonly root: unknown
  /** The kind tree's catalog version (`oas3_1`, `async2`, …). */
  readonly version: string
  /** The schema nodes of the document (a walk with `SCHEMA_POSITIONS`). */
  schemaPositions(): readonly SchemaPosition[]
}

/** The run's example validators (`RuleContext.examples`). */
export class RunExamples {
  readonly #host: ExamplesHost
  #positions: readonly SchemaPosition[] | undefined = undefined
  #lastOptions: ExamplesOptions | undefined = undefined
  #last: ExampleValidator | undefined = undefined

  constructor(host: ExamplesHost) {
    this.#host = host
  }

  /**
   * The document's validator for the options; a document of no example version gets one that finds nothing. The last
   * options object and its validator are kept: rules ask with the same object at every site.
   */
  validator(options: ExamplesOptions): ExampleValidator {
    if (options === this.#lastOptions && this.#last !== undefined) return this.#last
    this.#last = this.#validator(options)
    this.#lastOptions = options
    return this.#last
  }

  #validator(options: ExamplesOptions): ExampleValidator {
    const version = options.version ?? exampleVersionOf(this.#host.version)
    if (version === undefined) return none(options.semantics, "oas3_2")
    return exampleValidator(this.#host.root, { ...options, version, schemas: () => this.#schemas() })
  }

  #schemas(): readonly SchemaPosition[] {
    this.#positions ??= this.#host.schemaPositions()
    return this.#positions
  }
}
