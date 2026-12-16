// The compiled ruleset every loader produces and the engine runs. Types only.

import type { Scope } from "../kinds/index.ts"
import type { FileLocation, RuleLocations, UnresolvedReference, WrittenReference } from "./location-types.ts"
import type { Format, FormatFamily, JsonPath, SeverityNumber, SeverityOrOff, Suggestion } from "./types.ts"

/** The entry document of a run as rules see it: its source, its data as written and the formats detected. */
export interface RunDocument {
  /** The entry file (null for a document given as data). */
  readonly source: string | null
  /** The entry as written (the bundle may hold more: definitions hoisted from other files). */
  readonly data: unknown
  /** The formats of the ruleset the document matches; null when none does. */
  readonly formats: ReadonlySet<Format> | null
}

/** The members every rule of a compiled ruleset has (native and tree rules). */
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
  /**
   * The rule's message template (declarative rules): `{error}` is the report's message; `{property}`, `{value}`,
   * `{path}` and `{description}` name the result's place and the rule. Null: the report's message as it is.
   */
  readonly message: string | null
  /** The rule's severity; -1 (`off`): its results are dropped, so the engine does not run it. */
  readonly severity: SeverityOrOff
  /**
   * `false`: the rule does not run (disabled by the configuration: `rule: false` or `rule: "off"`, or left out by a
   * preset); absent or `true`: it runs. Independent of `severity`: a disabled rule keeps its severity. A rule named by a
   * location override runs anyway, with the override's severity where it applies, and gives no result elsewhere.
   */
  readonly enabled?: boolean
  /**
   * The rule is part of the recommended selection (`false`: a preset's recommended mode leaves it out). Metadata only:
   * loaders turn it into `enabled`; the engine never reads it.
   */
  readonly recommended: boolean
  readonly formats: readonly Format[] | null
  readonly documentationUrl: string | null
  /** Rule ids of other tools that name this rule (`FIELD_LOWER_SNAKE_CASE`); comment ignores accept them. */
  readonly aliases?: readonly string[]
  /** Categories (`MINIMAL`, `BASIC`, ...); selectable with `extends`/`use`. */
  readonly categories?: readonly string[]
  /** Which places results keep beyond their own (key ranges, related locations); absent: none. */
  readonly locations?: RuleLocations
}

// ---------------------------------------------------------------------------------------------------------------
// Native rules: kind subscriptions over the model (declarative rules, TypeScript rules, built-in protoapi rules)
// ---------------------------------------------------------------------------------------------------------------

// `Scope` is declared once, with the kind trees (`@api-spec/lint/rule` and `@api-spec/lint/kinds` publish the same type).
export type { Scope } from "../kinds/index.ts"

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
  /** Report at the key of the member; kept when the rule's `locations.keys` is set. */
  readonly onKey?: boolean
  /** The `$ref` site the node was reached through; kept when the rule's `locations.related` is set. */
  readonly from?: NativePlace
  /** Further places of the problem; kept when the rule's `locations.related` is set. */
  readonly related?: readonly NativePlace[]
  /** Values the problem's value may have been meant as; kept when non-empty. */
  readonly suggest?: readonly Suggestion[]
  /** The result's severity instead of the rule's; an override that turns the rule off wins. */
  readonly severity?: SeverityNumber
  /** The result's documentation URL instead of the rule's. */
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
  readonly document: RunDocument
  /** Every node of the given kinds in the API (model index). */
  nodes(kind: string): readonly ModelNode[]
  /**
   * The data the model was built on: the bundle (`needs: "raw"`) or the resolved tree (`needs: "resolved"`).
   * `document.data` is the entry as written. Set by `src/engine`.
   */
  readonly root?: unknown
  /**
   * The `$ref` as written at a node (or path) of the model: the reference text before bundling and where it is
   * written; undefined where no `$ref` is written. Set by `src/engine`.
   */
  writtenRef?(at: ModelNode | JsonPath): WrittenReference | undefined
  /** The reference node a node was reached through. Set by `src/engine`. */
  referencedFrom?(node: ModelNode): ModelNode | undefined
  /** Every reference of the bundle that cannot be resolved, one per site. Set by `src/engine`. */
  unresolvedReferences?(): readonly UnresolvedReference[]
  /**
   * The parsed document a URL names, relative to the entry (an Arazzo source description's `url`), when the host has
   * loaded it; undefined when it cannot be read. Optional.
   */
  sourceDocument?(url: string): unknown
  /**
   * The resolved tree of the bundle, built on first need, with the map of its paths to the bundle. Set by `src/engine`
   * on the walk of the bundle. Built-in rules only.
   */
  resolvedValues?(): ResolvedValues
}

/**
 * The resolved tree of a bundle (every local `$ref` replaced by its target, a reference on a cycle kept as written),
 * built from the bundle by the engine, and where a value at one of its paths is written in the bundle. Internal:
 * built-in rules only.
 */
export interface ResolvedValues {
  readonly tree: unknown
  /** The bundle path where the value at a path of the tree is written (a missing tail kept). */
  bundlePath(path: JsonPath): JsonPath
}

/**
 * A native rule: its tree rule (`tree`) or its v1 form (`on`, `when`, `check`, `create`, `finalize`: declarative kind
 * rules and third-party rules), which the tree engine runs through the v1 adapter. A rule with a tree rule runs it.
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
   * The rule reports every unresolved reference per site (`NativeRuleContext.unresolvedReferences`): a run where it is
   * active has no `unresolved-reference` results of its own.
   */
  readonly reportsUnresolvedReferences?: boolean
  when?(node: ModelNode): boolean
  check?(node: ModelNode, context: NativeRuleContext, state: S): void
  create?(): S
  finalize?(state: S, context: NativeRuleContext): void
  /**
   * Loads what the rule needs before it runs (a document schema): the engine awaits the promise before the native rules
   * run; undefined once loaded (nothing to await). Built-in rules only.
   */
  load?(): Promise<void> | undefined
}

export type Rule = NativeRule

// ---------------------------------------------------------------------------------------------------------------
// Rulesets
// ---------------------------------------------------------------------------------------------------------------

/** Severities of parser results, configurable per ruleset (`parserOptions`): repeated keys. */
export interface ParserOptions {
  readonly duplicateKeys: SeverityOrOff
}

/** An override scoped to a place inside a document (`a.yaml#/paths`): severities per rule at that path and below it. */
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
}
