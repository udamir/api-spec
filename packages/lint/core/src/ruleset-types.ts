// The compiled ruleset every loader produces and the engine runs. Types only.

import type { Scope } from "@api-spec/lint-kinds"
import type { FileLocation, RuleLocations, UnresolvedReference, WrittenReference } from "./location-types.ts"
import type {
  Format,
  FormatFamily,
  JsonPath,
  LintResult,
  Range,
  SeverityNumber,
  SeverityOrOff,
  Suggestion,
} from "./types.ts"

// ---------------------------------------------------------------------------------------------------------------
// Rule functions (Spectral's function contract)
// ---------------------------------------------------------------------------------------------------------------

/** One problem reported by a rule function; `path` defaults to the path the function was called on. */
export interface FunctionResult {
  readonly message: string
  readonly path?: JsonPath
}

export type FunctionOutput = readonly FunctionResult[] | void | undefined

/** Spectral's `IDocument`, as rule functions see it. */
export interface DocumentView {
  readonly source: string | null
  readonly data: unknown
  readonly diagnostics: readonly LintResult[]
  readonly formats?: ReadonlySet<Format> | null
  getRangeForJsonPath(path: JsonPath, closest?: boolean): Range | undefined
  /** Returns `obj` with its keys in source order when the parser knows it (Spectral's `alphabetical`). */
  trapAccess<T extends object>(obj: T): T
  /** Spectral's `Document#parserResult`: the parsed data and the parser's diagnostics. */
  readonly parserResult: { readonly data: unknown; readonly diagnostics: readonly LintResult[] }
}

/** Where a node of the resolved tree is written. */
export interface AssociatedItem {
  readonly document: DocumentView
  readonly path: JsonPath
  readonly missingPropertyPath: JsonPath
}

/** A node of Spectral's reference graph: the `$ref` nodes the dereference replaced, pointer → target. */
export interface ReferenceGraphNode {
  readonly refMap: Readonly<Record<string, string>>
}

/** The parts of json-ref-resolver's graph that rule functions read. */
export interface ReferenceGraphView {
  /** The entry, every document loaded and every `$ref` target (`unreferencedReusableObject`). */
  overallOrder(): string[]
  /**
   * The graph's nodes by name (the entry's source, `"root"` for a source-less entry): the entry's `refMap` is filled
   * (IBM's `computeRefsAtPaths`); the other nodes have an empty one.
   */
  readonly nodes: Readonly<Record<string, ReferenceGraphNode>>
}

/** Spectral's `IDocumentInventory`, as rule functions see it. */
export interface InventoryView {
  readonly document: DocumentView
  readonly resolved: unknown
  readonly unresolved: unknown
  readonly formats?: ReadonlySet<Format> | null
  /** Spectral's reference graph (json-ref-resolver's dependency graph), `null` when the data is not an object. */
  readonly graph: ReferenceGraphView | null
  readonly referencedDocuments: Readonly<Record<string, DocumentView>>
  findAssociatedItemForPath(path: JsonPath, resolved: boolean): AssociatedItem | null
}

/** The rule a function runs for, as Spectral passes it in `context.rule`. */
export interface RuleView {
  readonly name: string
  readonly description: string | null
  readonly message: string | null
  readonly severity: SeverityNumber
  readonly resolved: boolean
  readonly formats: readonly Format[] | null
}

export interface FunctionContext {
  readonly document: DocumentView
  readonly documentInventory: InventoryView
  readonly rule: RuleView
  readonly path: JsonPath
}

/**
 * A rule function. `validator` checks the function options when a ruleset is loaded and throws a
 * `RulesetValidationError`-compatible error (Spectral's `createRulesetFunction` contract).
 */
export type RuleFunction = ((
  input: unknown,
  options: unknown,
  context: FunctionContext,
) => FunctionOutput | Promise<FunctionOutput>) & {
  validator?: (options: unknown) => void
  /**
   * Declares the function memoizable: two calls of one rule clause on the same input object whose `memoKey(path)` is
   * equal return the same results relative to `context.path` (every result path starts with `context.path`), so the
   * engine may answer the second call from the first and rebase its paths. `() => ""` declares a function that
   * depends on its input and options only. Functions without it are never memoized.
   */
  memoKey?: (path: JsonPath) => string
}

/**
 * The shape of an invalid-option error thrown by a function's `validator` (or by the function itself): Spectral's
 * `RulesetFunctionValidationError`, with `path` starting with `functionOptions`. Validators may throw an
 * `AggregateError` of them. Loaders recognise it with `isFunctionOptionsError` without importing the functions.
 */
export interface FunctionOptionsErrorShape extends Error {
  readonly code: "invalid-function-options"
  readonly path: readonly string[]
}

// ---------------------------------------------------------------------------------------------------------------
// Spectral rules: `given` JSONPath expressions and `then` functions (compat selection)
// ---------------------------------------------------------------------------------------------------------------

/** One `then` item of a Spectral rule. */
export interface ThenClause {
  readonly field?: string
  readonly function: RuleFunction
  readonly functionName: string
  readonly functionOptions?: unknown
}

/**
 * A scoped alias a `given` target was resolved through. Spectral's `getGivenForFormats` picks the last of the alias'
 * targets one of whose formats is detected (none without detected formats); the `given` target applies when that is
 * target `index`.
 */
export interface AliasPick {
  /** The formats of each target of the alias, in order. */
  readonly targets: readonly (readonly Format[])[]
  readonly index: number
}

/**
 * `given` expressions, valid only when one of `formats` is detected (`null`: always) and Spectral picks every alias
 * target of `picks` (absent: no condition). Scoped aliases give several targets, which exclude each other.
 */
export interface GivenTarget {
  readonly formats: readonly Format[] | null
  readonly expressions: readonly string[]
  readonly picks?: readonly AliasPick[]
}

/** The members every rule of a compiled ruleset has (Spectral, native and tree rules). */
export interface RuleBase {
  /** The rule's name in the ruleset (its key in `Ruleset.rules`); location overrides name it. */
  readonly name: string
  /**
   * The result code: the rule id the configuration used (the display id of a catalog rule, D-53), which can differ
   * from `name` (one catalog rule compiles to several IR rules). Absent: `name`.
   */
  readonly code?: string
  /** The canonical id of the catalog rule this rule implements (D-53); absent for rules outside the catalog. */
  readonly canonical?: string
  readonly description: string | null
  readonly message: string | null
  /** The rule's severity; -1 (`off`): its results are dropped, so the engine does not run it. */
  readonly severity: SeverityOrOff
  /**
   * `false`: the rule does not run (Spectral's `Rule#enabled === false`: disabled by an `extends` mode, by `rule: false`
   * or `rule: "off"`, or not recommended under the `recommended` mode); absent or `true`: it runs. Independent of
   * `severity`: a disabled rule keeps its severity. A rule named by a location override runs anyway (Spectral enables
   * every rule that has overrides), with the override's severity where it applies.
   */
  readonly enabled?: boolean
  /**
   * Spectral's `recommended` (`false`: left out by the `recommended` extends mode). Metadata only: loaders turn it into
   * `enabled`; the engine never reads it.
   */
  readonly recommended: boolean
  readonly formats: readonly Format[] | null
  readonly documentationUrl: string | null
  /** Rule ids of other tools that name this rule (buf `FIELD_LOWER_SNAKE_CASE`); comment ignores accept them. */
  readonly aliases?: readonly string[]
  /** Categories (buf `MINIMAL`, `BASIC`, ...); selectable with `extends`/`use`. */
  readonly categories?: readonly string[]
  /** How results are located (missing members, key ranges, related locations); absent: Spectral's conventions. */
  readonly locations?: RuleLocations
}

export interface SpectralRule extends RuleBase {
  readonly type: "spectral"
  readonly given: readonly GivenTarget[]
  readonly then: readonly ThenClause[]
  readonly resolved: boolean
}

// ---------------------------------------------------------------------------------------------------------------
// Native rules: kind subscriptions over the model (declarative rules, TypeScript rules, built-in protoapi rules)
// ---------------------------------------------------------------------------------------------------------------

// `Scope` is declared once, with the kind trees (`@api-spec/lint/rule` and `@api-spec/lint/kinds` publish the same type).
export type { Scope } from "@api-spec/lint-kinds"

/** A node of the model: a document node seen as an instance of a kind. */
export interface ModelNode {
  /** Format kind, e.g. `oas:Operation`, `asyncapi:Message`, `proto:Field`. */
  readonly kind: string
  /** Canonical kinds of the node (a node can be a `Field` and an `Enum`). */
  readonly canonical: readonly string[]
  readonly family: FormatFamily
  readonly value: unknown
  readonly key: string | number | undefined
  readonly scope: Scope
  readonly path: JsonPath
  pointer(): string
  /** Nearest ancestor, optionally the nearest one of a kind (format or canonical). */
  parent(kind?: string): ModelNode | undefined
  /** Canonical property (`name`, `description`, `deprecated`, ...); `undefined` when the format has none. */
  get(property: string): unknown
}

export interface NativeReport {
  readonly message: string
  /** The node the problem is at (default: the checked node). */
  readonly at?: ModelNode
  /** A path below `at` (or the checked node), e.g. a member that is missing or wrong. */
  readonly path?: JsonPath
  /** A place in a file of the bundle instead of `at` and `path` (an unresolved reference's site, a written `$ref`). */
  readonly location?: FileLocation
  /** Report at the key of the member (Redocly's `reportOnKey`); kept when the rule's `locations.keys` is set. */
  readonly onKey?: boolean
  /** The `$ref` site the node was reached through (Redocly's `from`); kept when the rule's `locations.related` is set. */
  readonly from?: NativePlace
  /** Further places of the problem; kept when the rule's `locations.related` is set. */
  readonly related?: readonly NativePlace[]
  /** Values the problem's value may have been meant as (Redocly's `suggest`); kept when non-empty. */
  readonly suggest?: readonly Suggestion[]
  /** The result's severity instead of the rule's (Redocly's `forceSeverity`); an override that turns the rule off wins. */
  readonly severity?: SeverityNumber
  /** The result's documentation URL instead of the rule's (Redocly's per-report `reference`). */
  readonly documentationUrl?: string
}

/** A place a native rule names besides the problem's own: as in `NativeReport`, with an optional message. */
export interface NativePlace {
  readonly at?: ModelNode
  readonly path?: JsonPath
  readonly location?: FileLocation
  readonly onKey?: boolean
  readonly message?: string
}

export interface NativeRuleContext {
  report(report: NativeReport): void
  readonly options: Readonly<Record<string, unknown>>
  readonly document: DocumentView
  /** Every node of the given kinds in the API (model index). */
  nodes(kind: string): readonly ModelNode[]
  /**
   * The data the model was built on: the bundle (`needs: "raw"`) or the resolved tree (`needs: "resolved"`).
   * `document.data` is the entry as written (design 13 F5). Set by `@api-spec/lint-engine`.
   */
  readonly root?: unknown
  /**
   * The `$ref` as written at a node (or path) of the model: the reference text before bundling and where it is
   * written; undefined where no `$ref` is written (design 13 F4). Set by `@api-spec/lint-engine`.
   */
  writtenRef?(at: ModelNode | JsonPath): WrittenReference | undefined
  /** The reference node a node was reached through (Redocly's `rawLocation`, F6). Set by `@api-spec/lint-engine`. */
  referencedFrom?(node: ModelNode): ModelNode | undefined
  /** Every reference of the bundle that cannot be resolved, one per site (F7). Set by `@api-spec/lint-engine`. */
  unresolvedReferences?(): readonly UnresolvedReference[]
  /**
   * The parsed document a URL names, relative to the entry (an Arazzo source description's `url`), when the host has
   * loaded it; undefined when it cannot be read (Redocly's `collectSourceDescriptionOperationIds`). Optional.
   */
  sourceDocument?(url: string): unknown
  /**
   * Spectral's resolved tree of the bundle, materialized on first need (values by need, stage T3), with the map of its
   * paths to the bundle. Set by `@api-spec/lint-engine` on the walk of the bundle. Built-in rules only.
   */
  resolvedValues?(): ResolvedValues
}

/**
 * Spectral's resolved tree of a bundle (api-ref-bundler's cut-mode dereference), built from the bundle by the engine,
 * and where a value at one of its paths is written in the bundle. Internal: built-in rules only.
 */
export interface ResolvedValues {
  readonly tree: unknown
  /**
   * The bundle path (with a missing tail where Spectral's mapping keeps one) whose place in the files is the place
   * Spectral's mapping gives the path of the resolved tree.
   */
  bundlePath(path: JsonPath): JsonPath
}

/**
 * A native rule: its tree-rule port (`tree`, the built-in rules since stage T7) or its v1 form (`on`, `when`, `check`,
 * `create`, `finalize`: Arazzo's rules, Redocly's configurable rules, declarative kind rules, the buf rules' document
 * route and third-party rules), which the tree engine runs through the v1 adapter. A rule with a port runs it.
 */
export interface NativeRule<S = unknown> extends RuleBase {
  readonly type: "native"
  /** The kinds the v1 form subscribes to (none for a rule that is only its port). */
  readonly on?: readonly string[]
  readonly needs: "raw" | "resolved"
  readonly options: Readonly<Record<string, unknown>>
  /** Formats families the rule applies to (`null`: all). */
  readonly families: readonly FormatFamily[] | null
  /**
   * The rule reports every unresolved reference per site (`NativeRuleContext.unresolvedReferences`; Redocly's
   * `no-unresolved-refs`): a run where it is active has no `invalid-ref` diagnostics, as with
   * `referenceDiagnostics: "none"` (design 13 F7, D-62).
   */
  readonly reportsUnresolvedReferences?: boolean
  when?(node: ModelNode): boolean
  check?(node: ModelNode, context: NativeRuleContext, state: S): void
  create?(): S
  finalize?(state: S, context: NativeRuleContext): void
  /**
   * Loads what the rule needs before it runs (a document schema, stage T3): the engine awaits the promise before the
   * native rules run, on either engine; undefined once loaded (nothing to await). Built-in rules only.
   */
  load?(): Promise<void> | undefined
}

export type Rule = SpectralRule | NativeRule

// ---------------------------------------------------------------------------------------------------------------
// Rulesets
// ---------------------------------------------------------------------------------------------------------------

/** Severities of Spectral's parser diagnostics, configurable per ruleset (`parserOptions`). */
export interface ParserOptions {
  readonly duplicateKeys: SeverityOrOff
  readonly incompatibleValues: SeverityOrOff
}

/** A Spectral override scoped to locations inside a document (`files: ["a.yaml#/paths"]`): severities per rule. */
export interface LocationOverride {
  readonly source: string
  readonly path: JsonPath
  readonly rules: Readonly<Record<string, SeverityOrOff>>
}

/** A ruleset as the engine runs it on one document: overrides for the document's source are already applied. */
export interface Ruleset {
  readonly rules: Readonly<Record<string, Rule>>
  /** Every format the ruleset and its rules know, for detection and the `unrecognized-format` message. */
  readonly formats: readonly Format[]
  readonly parserOptions: ParserOptions
  readonly locationOverrides: readonly LocationOverride[]
  /**
   * Whose diagnostics a run reports: Spectral's (the default: `invalid-ref`, and the parser diagnostics of referenced
   * documents whatever `parserOptions` say) or Redocly's (`redocly`: no `invalid-ref`, whose unresolved references only
   * `no-unresolved-refs` reports, and `parserOptions` applied to every document; D-54).
   */
  readonly diagnostics?: "spectral" | "redocly"
}
