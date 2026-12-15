// Tree rules (design chapter 16 §16.4): the native rule format of the tree engine. The rule API of `@api-spec/lint/rule`
// (`RuleDefinition`, the node view, the rule context, reports) and the internal IR (`TreeRule`). Types only.
//
// Visitors and predicates are declared with method syntax, so their parameters are bivariant: a rule with its own state
// and options type is still a `RuleDefinition` (the engine holds rules of many state types in one list).

import type { Family } from "../kinds/index.ts"
import type { ExampleParameters, ExampleValidator, ExampleVersion, Semantics } from "@api-spec/jv/examples"
import type { AdapterFacts } from "./graphql-types.ts"
import type { FileLocation, RuleLocations, UnresolvedReference, WrittenReference } from "./location-types.ts"
import type { RuleBase, Scope } from "./ruleset-types.ts"
import type { JsonPath, Range, Segment, Suggestion } from "./types.ts"

/** Severity of a rule as authored. */
export type Severity = "error" | "warn" | "info" | "hint"

// `Family` is declared once, with the kind trees (`@api-spec/lint/rule` and `@api-spec/lint/kinds` publish the same type).
export type { Family } from "../kinds/index.ts"

/**
 * Options of a rule, as configured (or the rule's defaults): the rule's own type `O` narrows it (`defineRule` infers it
 * from `options.defaults`).
 */
export type Options = Readonly<Record<string, unknown>>

/**
 * The profile whose messages and locations a run uses: native wording, or a vendor's (`redocly`, `spectral`), as the
 * configuration chose (the `compat` option, or the configuration file's dialect). An open string set (extension point,
 * design §16.4.8): new vendor profiles are minor; a rule meets an unknown profile with its native wording (as
 * `ctx.message` does), so exhaustive switches over it are not promised.
 */
export type Profile = "native" | "redocly" | "spectral" | (string & {})

/**
 * `$ref` handling of path targets: `"written"` (default) sees the `$ref` object and its member and does not enter the
 * target; `"resolved"` sees Spectral's resolved tree (`resolved: true`): at a local `$ref` the path continues into the
 * target (its siblings ignored, the `$ref` object itself not visited), `node.path` is the resolved path (the site's
 * path and the members below it) and `node.writtenPath` where the value is written; a `$ref` on a cycle is kept as
 * written, as the dereference keeps it, and members the bundle hoisted from other files are not part of the tree.
 */
export type Follow = "written" | "resolved"

/**
 * The `$ref` a node is written as: at a reference site, or where bundling inlined a `$ref` to another file. Sealed
 * (implemented by the engine only): new members are minor (extension point, design §16.4.8).
 */
export interface RefView {
  /** The `$ref` as written in its file (in the bundle when the host does not know the written text). */
  readonly written: string
  /** The file the `$ref` is written in (undefined when the host does not know it). */
  readonly source: string | undefined
  /** The bundle holds the target in place of the `$ref` (a reference to another file): the node is the target. */
  readonly inlined: boolean
  /** The kind the target is visited with; undefined when the target does not resolve to an object. */
  readonly targetKind: string | undefined
  /** Where the target is written; undefined when the reference does not resolve. */
  readonly targetPath: JsonPath | undefined
}

/**
 * A kind node above the visited one (its parent chain passes through `$ref` sites). Sealed (implemented by the engine
 * only): new members are minor (extension point, design §16.4.8).
 */
export interface ParentView {
  /** The node's value (the document's own value: read it, never modify it). */
  readonly value: unknown
  /** The node's key in its container (a member name or an array index); undefined at the root. */
  readonly key: Segment | undefined
  /** The node's format kind (`oas:Operation`). */
  readonly kind: string
  /** The node's canonical labels, as a visit at it sees them. */
  readonly labels: readonly string[]
  /** A `$ref` site whose target the walk visits below it. */
  readonly reference: boolean
  /** Where the node is written. */
  readonly path: JsonPath
  /** The nearest kind node above this one, optionally of a format kind or label. */
  parent(kind?: string): ParentView | undefined
}

/**
 * What a visitor sees at a node. One object per run, updated in place: valid only during the call, read-only; copy
 * what you keep (`path` and `writtenPath` are fresh arrays per read; `value` is the document's own value). No promise
 * on the identity of the view across calls. Sealed (implemented by the engine only): new members are minor (extension
 * point, design §16.4.8). Kind, label, family and version names are open string sets: new ones are minor.
 */
export interface NodeView {
  /** The value at the position (the document's own value: read it, never modify it). */
  readonly value: unknown
  /** The value's key in its container (a member name or an array index); undefined at the root. */
  readonly key: Segment | undefined
  /** The object or array the value is a member of (undefined at the root). */
  readonly container: unknown
  /** Format kind of the position (`oas:Operation`); `""` on a path position that is no kind node. */
  readonly kind: string
  /** Canonical labels of this visit, value- and scope-dependent ones included. */
  readonly labels: readonly string[]
  /** The API type of the document (`openapi`, `asyncapi`, `arazzo`, `graphapi`, `protoapi`, or a provider's). */
  readonly family: Family
  /** The catalog version (`oas3_1`, `async2`, `arazzo1`, `graphapi`, `protoapi`). */
  readonly version: string
  /** The request or response side the node belongs to; null outside both. */
  readonly scope: Scope
  /** The path of this visit (fresh array per read): the resolved path for `follow: "resolved"` targets. */
  readonly path: JsonPath
  /** Where the value is written in the bundle (fresh array per read); differs from `path` below a followed `$ref`. */
  readonly writtenPath: JsonPath
  /** Reached through a `$ref` (a followed target, or a node below one). */
  readonly followed: boolean
  /** The nearest kind node above, through `$ref` sites, optionally of a format kind or label. */
  parent(kind?: string): ParentView | undefined
  /**
   * The `$ref` the node is written as: at a `$ref` site, or at a node bundling inlined from another file (`inlined`,
   * the node is the target; only in the walk of the bundle); undefined elsewhere.
   */
  ref(): RefView | undefined
  /** A canonical property (`name`, `description`, `deprecated`, `required`, `type`, `path`, `method`, …). */
  prop(name: string): unknown
}

/** A place a report names besides its own. */
export interface ReportPlace {
  /** A path below the visited node. */
  readonly path?: JsonPath
  /** An absolute path (instead of the visited node's). */
  readonly at?: JsonPath
  /** A place in a file of the bundle. */
  readonly location?: FileLocation
  /** The key of the place instead of its value (Redocly's `reportOnKey`); needs the rule's `locations.keys`. */
  readonly onKey?: boolean
  /** The place's own message (a related location's). */
  readonly message?: string
}

/**
 * A problem. `path` is below the visited node (the root in `finalize`), `at` absolute. `onKey`, `from` and `related`
 * are opt-in per rule: they reach the result only when the rule's `locations` keep them (`keys: true` for `onKey`,
 * `related: true` for `from` and `related`); without them the result has the value's range and no related locations,
 * as a Spectral rule's. One options object (extension point, design §16.4.8): new optional fields are minor, their
 * default keeps the previous behaviour.
 */
export interface Report extends ReportPlace {
  /** The result's message (`ctx.message(id, args)` gives the rule's template in the run's profile). */
  readonly message: string
  /**
   * The range in the document's text the result names, instead of the range its path is written at: for adapters whose
   * facts know token positions (a GraphQL name token, `ctx.adapterFacts`). The result's path stays the report's.
   */
  readonly range?: Range
  /** The `$ref` site the node was reached through (Redocly's `from`): a place, or `"site"` for the visit's own site. */
  readonly from?: ReportPlace | "site"
  /** Further places of the problem (Redocly's several locations); kept with the rule's `locations.related`. */
  readonly related?: readonly ReportPlace[]
  /** Values the problem's value may have been meant as (Redocly's "Did you mean" lines). */
  readonly suggest?: readonly Suggestion[]
  /** The result's severity instead of the rule's. */
  readonly severity?: Severity
  /** The result's documentation page instead of the rule's. */
  readonly documentationUrl?: string
}

/**
 * Message templates by message id, per profile (`native` required, a vendor's wording optional); `{name}` placeholders.
 */
export type Messages = Readonly<
  Record<string, { readonly native: string; readonly redocly?: string; readonly spectral?: string }>
>

/**
 * Options of `RuleContext.examples`: the document's example validator for a semantics, with any parameter of the example
 * engine over its preset (`ExampleParameters` of `@api-spec/jv/examples`: `closed`, `allErrors`, `refSiblings`,
 * `wording`, `items`, …). One options object (extension point, design §16.4.8): new optional fields are minor, their
 * default keeps the previous behaviour.
 */
export interface ExamplesOptions extends ExampleParameters {
  /** The preset the parameters start from: aspec lint's native wording, Redocly's, Spectral's or a plain Ajv's. */
  readonly semantics: Semantics
  /** The specification version (default: the document's, from its kind tree). */
  readonly version?: ExampleVersion
  /** Parameters merged over the preset before the options' own (a host-defined preset). */
  readonly parameters?: ExampleParameters
}

/**
 * @internal What the bundler knows of a run's document beyond its data (the v1 API's `document`, `writtenRef` and
 * `unresolvedReferences`), for the built-in rules ported from the v1 API (stage T2): not part of the public rule API.
 */
export interface BundleFacts {
  /** The entry file (null for a document given as data). */
  readonly source: string | null
  /** The entry as written (the bundle may hold more: definitions hoisted from other files). */
  readonly data: unknown
  /** The walked data: the bundle (the entry and the definitions bundling hoisted into it); absent: `data`. */
  readonly root?: unknown
  /**
   * The bundle holds content of other files. When false, the bundle is the entry itself and a `$ref` is written exactly
   * where the bundle holds one (`writtenRef` answers only there).
   */
  readonly bundled: boolean
  /** The `$ref` as written in its file at a path of the bundle; undefined where none is written. */
  writtenRef(path: JsonPath): WrittenReference | undefined
  /** Every `$ref` site of the bundle that does not resolve. */
  unresolved(): readonly UnresolvedReference[]
  /**
   * The range of the node at a path of the bundle as written, without a closest ancestor; undefined where nothing is
   * written there. Absent where the host knows no positions. Buf's SYNTAX_SPECIFIED and IMPORT_USED read it.
   */
  range?(path: JsonPath): Range | undefined
  /** The facts the document's adapter recorded, by API family (`RuleContext.adapterFacts`). */
  readonly adapterFacts?: Partial<AdapterFacts>
}

/**
 * The rule's view of one run: one object per (rule, document), created before the walk. Sealed (implemented by the
 * engine only): new members are minor (extension point, design §16.4.8).
 */
export interface RuleContext<S = unknown, O extends Options = Options> {
  /** The rule's options as configured, merged with `options.defaults` by the configuration. */
  readonly options: O
  /** The collector state `create` made (undefined without `create`). */
  state: S
  /** The run's profile: which wording `message` picks and which vendor conventions results follow. */
  readonly profile: Profile
  /** Reports a problem at the visited node (at the document root in `finalize`). */
  report(report: Report): void
  /** A message of the rule's table in the run's profile (the native one when the profile has none), filled in. */
  message(id: string, args?: Readonly<Record<string, unknown>>): string
  /** The parsed document an Arazzo source description's `url` names, when the host loaded it. */
  sourceDocument(url: string): unknown
  /**
   * The document's example validator (`@api-spec/jv/examples`) for these options: one per (document, options), shared by
   * every rule of the run and memoized per source location (a value reached from several sites is validated once).
   */
  examples(options: ExamplesOptions): ExampleValidator
  /**
   * @internal What the document's adapter knows beyond the document's data, by API family (design §16.4.8, namespaced
   * additions): `adapterFacts("graphapi")` gives a GraphQL schema's syntax tree (`GraphqlFacts`); undefined for a
   * document of another family or without facts. Built-in rules only in 1.0: publishing it freezes the syntax tree, so
   * it is published after its own review (a new member of this sealed interface is a minor change).
   */
  adapterFacts?<F extends keyof AdapterFacts>(family: F): AdapterFacts[F] | undefined
  /** @internal The bundle's facts of the document (built-in rules only; absent on the resolved tree). */
  readonly bundle?: BundleFacts | undefined
}

/** A visitor (bivariant in its parameters). */
export type Visitor<S = unknown, O extends Options = Options> = {
  visit(node: NodeView, ctx: RuleContext<S, O>): void
}["visit"]

/** A node filter (bivariant in its parameters). */
export type NodeFilter<S = unknown, O extends Options = Options> = {
  when(node: NodeView, ctx: RuleContext<S, O>): boolean
}["when"]

/**
 * A position of a path tree: what runs there. Authored by rules: new optional fields are minor (extension point, design
 * §16.4.8).
 */
export interface PathNode<S = unknown, O extends Options = Options> {
  /** Runs at every node at this position (that passes `kinds` and `when`). */
  readonly visit?: Visitor<S, O>
  /** Only nodes whose kind or labels include one of these. */
  readonly kinds?: readonly string[]
  /** Only nodes for which it returns true. */
  readonly when?: NodeFilter<S, O>
}

/**
 * A path tree in json-crawl syntax: `"/name"` (key `name`), `"/x-*"` (a prefix, string keys only), `"/*"` (any key or
 * index), `"/**"` (any depth below), `"/0"` (an index). Precedence exact > longest prefix > `/*`, `/**` carried down;
 * every matching position runs (rule trees merge). Names are escaped: `~1` is `/`, `~0` is `~`, `~2` a literal `*`
 * (`"/~1pets"` is the key `/pets`, `"/x-~2"` the key `x-*`; a key ending in an unescaped `*` is a prefix).
 */
export interface PathTree<S = unknown, O extends Options = Options> extends PathNode<S, O> {
  /** The positions below this one, by key pattern (`"/name"`, `"/x-*"`, `"/*"`, `"/**"`, `"/0"`). */
  readonly [key: `/${string}`]: PathTree<S, O> | undefined
}

/**
 * A tree rule as authored (`defineRule`). One options object (extension point, design §16.4.8): new optional fields are
 * minor, their default keeps the previous behaviour. `options.defaults` are the rule's defaults; the configuration
 * that enables the rule merges them with its own options.
 */
export interface RuleDefinition<S = unknown, O extends Options = Options> {
  /** Canonical id: the result code. */
  readonly id: string
  /** The results' severity unless the configuration or a report sets one. */
  readonly severity: Severity
  /** One line: what the rule checks (`RuleInfo.description` of `Linter.rules()`). */
  readonly description?: string
  /** The rule's documentation page: the results' `documentationUrl`. */
  readonly documentationUrl?: string
  /** API types the rule runs on (absent: every type that has one of its targets). */
  readonly families?: readonly Family[]
  /** Catalog versions the rule runs on (absent: every version). */
  readonly versions?: readonly string[]
  /** The rule's options: `defaults` gives their type and the values used where the configuration sets none. */
  readonly options?: { readonly defaults: O }
  /** Kind targets: format kinds or labels with the rule's `visit`, or a visitor per kind. */
  readonly kinds?: readonly string[] | Readonly<Record<string, Visitor<S, O>>>
  /** Path targets per API type. */
  readonly paths?: Readonly<Partial<Record<Family, PathTree<S, O>>>>
  /** `$ref` handling of the path targets (default `"written"`). */
  readonly follow?: Follow
  /** Kind targets: check each object once over every kind and scope it is visited with (default true). */
  readonly once?: boolean
  /** Node filter of the kind targets. */
  readonly when?: NodeFilter<S, O>
  /** Kind targets: the visitor of the kinds listed in `kinds` (a `kinds` map has a visitor per kind instead). */
  readonly visit?: Visitor<S, O>
  /**
   * Kind targets: runs after the node's children were walked (post-order: Redocly's `leave` visitors), with the node
   * as `visit` saw it; skipped where `once` or `when` skipped the visit.
   */
  readonly leave?: Visitor<S, O>
  /**
   * A scoped collector: `create` makes one state per node of this kind or label (an owner: a workflow, an operation);
   * `ctx.state` is the state of the nearest owner at or above the visited node (one state for the nodes outside every
   * owner), and `finalize` runs once per state after the walk, in the order the states were created.
   */
  readonly scope?: string
  /** Runs at `$ref` sites of the rule's kinds (with `node.ref()`). */
  readonly ref?: Visitor<S, O>
  /** Collector: state per document, created before the walk. */
  create?(options: O): S
  /** Collector: reports after the walk. */
  finalize?(ctx: RuleContext<S, O>): void
  /** Message templates per profile (`ctx.message(id, args)`). */
  readonly messages?: Messages
  /**
   * How results are located (default: Spectral's conventions). `keys: true` is needed for `onKey`, `related: true` for
   * `from` and `related` of `ctx.report`; `missingMember: "member"` keeps a missing member in the result's path.
   */
  readonly locations?: RuleLocations
}

// A v1 native rule may carry its port to the tree-rule API (design chapter 16 §16.8.3, stage T1): the tree engine runs
// the port, the model engine keeps running `check` (the oracle of the engine differential) until T7 removes the v1 API.
// Declared here, next to `RuleDefinition`, so the two type modules do not import each other.
declare module "./ruleset-types.ts" {
  interface NativeRule<S> {
    /** The rule as a tree rule: the tree engine runs it instead of adapting `check`. */
    readonly tree?: RuleDefinition
    /**
     * Where `engine: "auto"` runs the rule: `"document"` runs its v1 form in a walk pruned to its kinds (the buf rules,
     * which subscribe to the document kind alone and read its value: their functions share one index per document,
     * faster than their ports in the walk of the whole tree; stage T6); by default it runs on the tree engine as its
     * port, else as its `check` through the v1 adapter. `"tree"`: a rule with path targets, which has no v1 form
     * (declarative `paths`, stage T5).
     */
    readonly route?: "document" | "tree"
  }
}

/** The internal IR of a tree rule: the ruleset fields of every rule plus the definition. */
export interface TreeRule extends RuleBase {
  readonly type: "tree"
  readonly rule: RuleDefinition
  readonly options: Options
  /** API types the rule runs on (`null`: every type that has one of its targets). */
  readonly families: readonly string[] | null
  /** Catalog versions the rule runs on (`null`: every version). */
  readonly versions: readonly string[] | null
  /** Called with the rule's context right after its `create` (the v1 adapter reports its `create` failure there). */
  readonly start?: (ctx: RuleContext) => void
  /**
   * More path trees per API type, each a position of its own (not merged with the others, so an exact key of one does
   * not hide the `"/*"` of another): converted Spectral rules, one tree per `given` expression.
   */
  readonly roots?: Readonly<Record<string, readonly PathTree[]>>
}
