// Public types of the `@api-spec/lint` library (entries `.` and `/embed`). Types only.

import type {
  AbortSignalLike,
  JsonPath,
  LintResult,
  Location,
  ParsedDocument,
  SuppressionDirective,
  TextEncoding,
} from "@api-spec/lint-core"
import type { LoadedRuleset, LoadOptions } from "@api-spec/lint-loader"
import type { CompatMode } from "@api-spec/lint-rulesets"
import type { EngineChoice } from "./engine-choice.ts"

/** A lint result: Spectral's `IRuleResult` plus the JSON Pointer of `path` in the result's `source`. */
export interface Result extends LintResult {
  /** RFC 6901 pointer of `path` (`/paths/~1pets/get`; `""` for the root), in the file the node is written in. */
  readonly pointer: string
}

/**
 * A ruleset: a configuration file (`aspec-lint.yaml`, a Spectral ruleset in YAML, JSON, JavaScript or TypeScript,
 * `redocly.yaml`, a vacuum ruleset, a `buf.yaml`), a built-in name (`aspec:recommended`, `spectral:oas`, …), or a
 * ruleset `loadRuleset` or `Linter.ruleset` returned.
 */
export type RulesetInput = string | LoadedRuleset

/**
 * What `lint` reads: a path (JSON or YAML document, GraphQL schema, `.proto` file, `buf.yaml`, or a directory of
 * `.proto` modules), `.proto` files, directories and `buf.yaml` files grouped into their modules, or text with an
 * optional source name (its file name for relative `$ref`s and for the results' `source`).
 */
export type LintInput =
  | string
  | { readonly file: string }
  | { readonly proto: readonly string[] }
  | { readonly text: string; readonly source?: string | null }

/**
 * A document parsed by `@api-spec/lint-adapters`: an input of the library's own tools and tests (not exported by the
 * public entries).
 */
export interface ParsedInput {
  readonly document: ParsedDocument
}

/** Every input the library reads: the public ones and a parsed document (not exported by the public entries). */
export type AnyInput = LintInput | ParsedInput

/**
 * Options of `lint`, `createLinter`, `explain`. One options object (extension point, design §16.4.8): new optional
 * fields are minor, their default keeps the previous behaviour.
 */
export interface LintOptions {
  /** The ruleset for every document. Absent: the discovered ruleset file, else the built-in ruleset per format. */
  readonly ruleset?: RulesetInput
  /** Directory of ruleset discovery and of relative paths (default `process.cwd()`). */
  readonly cwd?: string
  /**
   * Look for Spectral's default ruleset file (`.spectral.yaml`, …) in `cwd` when no ruleset is given (default true).
   */
  readonly discover?: boolean
  /**
   * Use the built-in ruleset of the document's format (`spectral:oas`, `spectral:asyncapi`, `aspec:protoapi`)
   * when no ruleset is given or found (default true). False: such a document rejects with `ruleset-not-found`.
   */
  readonly defaults?: boolean
  /** Spectral's `ignoreUnknownFormat`. */
  readonly ignoreUnknownFormat?: boolean
  /** Text encoding of documents read from files (default `utf8`). */
  readonly encoding?: TextEncoding
  /** Directory file references are confined to (default: each entry document's directory; DECISIONS D-06). */
  readonly root?: string
  /** Hosts remote `$ref`s may be fetched from (default: none). */
  readonly allowRemote?: readonly string[]
  /**
   * `"follow"` (default): `$ref`s are read and dereferenced. `"ignore"`: `$ref` members are plain data and no other
   * file is read, as with Spectral's no-op resolver (a json-ref-resolver that finds no reference).
   */
  readonly references?: "follow" | "ignore"
  /** An aborted run rejects with `AspecLintError("aborted")`. */
  readonly signal?: AbortSignalLike
  /** Options of `@api-spec/lint-loader` for ruleset files (remote rulesets, ignored rule properties, IO). */
  readonly loader?: LoadOptions
  /**
   * Result cache directory (the command line's cache directory): results of JSON and YAML documents read from files are
   * kept in `<cache>/<version>/results` and reused while the document, every file its bundle read or probed, the
   * ruleset, the options, `@api-spec/lint` and Node are unchanged. Absent: no result cache.
   */
  readonly cache?: string
  /**
   * Worker processes of `lintFiles` (default 1: every document in this thread). `"auto"`: one per mebibyte of entry
   * documents to lint, at most half the available parallelism; fewer than two means this thread. Also the threads that
   * may build one large protobuf module (several MiB, `@api-spec/lint-adapters` "Large modules"); `"auto"` there: every
   * core, at most 8.
   */
  readonly workers?: number | "auto"
  /**
   * The vendor profile of catalog rules (D-54): `auto` (default) keeps each rule's profile as the configuration that
   * set it chose (`.spectral.*`: Spectral's, `redocly.yaml`: Redocly's, `aspec-lint.yaml`: native); `spectral`,
   * `redocly` and `native` give every rule with that implementation that profile and (`spectral`, `redocly`) that
   * vendor's rule id as its result code; `vacuum` only vacuum's ids as result codes (no vacuum profile). Rulesets built
   * from the unified catalog read it: the built-in `spectral:*` presets (by name, as the default, and as extended by
   * ruleset files, whose own `rules` keep overriding them by Spectral's names) under `vacuum`, `redocly` and `native`;
   * a rule without such an implementation keeps Spectral's (D-66). `spectral` changes no result. Part of the result
   * cache key. An unknown mode throws `AspecLintError("unsupported-input")`.
   */
  readonly compat?: CompatMode
  /**
   * @internal The engine choice (design chapter 16 §16.6.1; `aspec lint --engine`, an escape hatch, not API): `auto`
   * (default) runs native rules on the tree engine's walk, each as its tree-rule port or through the v1 adapter, and
   * the buf rules at the document node; `tree` runs every native rule's port and the certified Spectral rules on the
   * tree route; `fallback` routes as `auto`. Part of the result cache key (unless `auto`). An unknown engine throws
   * `AspecLintError("unsupported-input")` (`model` too: the model crawl is gone since stage T7).
   */
  readonly engine?: EngineChoice
  /**
   * Ignore files: exact-pointer suppressions by file, rule and pointer in Redocly's `.redocly.lint-ignore.yaml` format
   * (design 13 F8). A result is suppressed when an entry names its file, its exact pointer (a missing member kept, as
   * the Redocly and native profiles report it) and its rule: the id as written or, for a Redocly id, the catalog rule
   * it is an alias of, whatever display id or profile the rule runs under. Default: the file next to every
   * `redocly.yaml` the configuration is built from, else (unless `discover` is false) `.redocly.lint-ignore.yaml` in
   * `cwd`, as Redocly CLI finds it. A list replaces that (relative to `cwd`); `[]` reads none. Part of the result cache
   * key.
   */
  readonly ignoreFiles?: readonly string[]
  /**
   * False: the ignore files are read (for `Linter.generateIgnoreFile` and `Linter.suppressions`) but suppress nothing,
   * as for Redocly's `--generate-ignore-file`. Default true.
   */
  readonly applyIgnoreFiles?: boolean
}

/** An entry of an ignore file that suppressed no result of the documents linted. */
export interface UnusedSuppression {
  /** The ignore file. */
  readonly ignoreFile: string
  /** The document as the ignore file names it (relative to the ignore file's directory, or a URL). */
  readonly file: string
  /** The document resolved: an absolute path or a URL, as results name their `source`. */
  readonly source: string
  /** The rule id as written (the vendor's id). */
  readonly rule: string
  /** The pointer as written (Redocly's `#/paths/~1pets/get/summary`). */
  readonly pointer: string
}

/** What the ignore files did so far. */
export interface SuppressionReport {
  /** The ignore files read. */
  readonly files: readonly string[]
  /** Their distinct entries (file, rule, pointer). */
  readonly entries: number
  /** Results the entries suppressed (Redocly's "explicitly ignored" problems). */
  readonly suppressed: number
  /**
   * Entries that suppressed nothing, among the files linted so far: the entry documents and the files their results
   * (suppressed or not) are in. A referenced file with no result at all is not counted as linted.
   */
  readonly unused: readonly UnusedSuppression[]
  /** What could not be read in the ignore files, one line each (`<file>: <what>`). */
  readonly notes: readonly string[]
}

/** The results of one linted document, for `Linter.generateIgnoreFile`. */
export interface LintedResults {
  /** The entry document (relative to `cwd`). */
  readonly document: string
  /** The document's results, as `lint` gave them. */
  readonly results: readonly Result[]
}

/** A written ignore file. */
export interface GeneratedIgnoreFile {
  /** The path of the ignore file written. */
  readonly file: string
  /** The problems written (results without a file are not). */
  readonly problems: number
}

/** What the reporters and a ruleset overview need to know about one rule. */
export interface RuleInfo {
  /** The rule's name as the ruleset names it (the results' `code`). */
  readonly name: string
  /** One line: what the rule checks; undefined when the ruleset gives none. */
  readonly description: string | undefined
  /** The rule's documentation page; undefined when the ruleset names none. */
  readonly documentationUrl: string | undefined
  /** 0 error, 1 warn, 2 info, 3 hint; -1 off. */
  readonly severity: number
  /** False when the rule does not run (disabled by `extends` mode, `off`, or not recommended). */
  readonly enabled: boolean
}

/**
 * A linter keeps the loaded ruleset between runs. Sealed (made by `createLinter` only): new members are minor (extension
 * point, design §16.4.8).
 */
export interface Linter {
  /** Lints every document of the input; results in document order, each document's in Spectral's order. */
  lint(input: LintInput): Promise<Result[]>
  /** @internal A document parsed by `@api-spec/lint-adapters`. */
  lint(input: ParsedInput): Promise<Result[]>
  /**
   * Lints several inputs, in worker processes when `workers` allows: yields each input's results (as `lint` gives them)
   * in input order, whatever order the workers finish in; rejects at the first input, in order, whose lint fails.
   * `Array.fromAsync(linter.lintFiles(inputs))` collects them.
   */
  lintFiles(inputs: readonly LintInput[]): AsyncGenerator<Result[], void, undefined>
  /** @internal Inputs that include documents parsed by `@api-spec/lint-adapters` (linted in this thread). */
  lintFiles(inputs: readonly AnyInput[]): AsyncGenerator<Result[], void, undefined>
  /**
   * The ruleset given or discovered (loaded on first call); undefined when there is none. Rejects as the loader does.
   */
  ruleset(): Promise<LoadedRuleset | undefined>
  /** The rules of every ruleset used so far: the given or discovered one first, then built-in ones in order of use. */
  rules(): readonly RuleInfo[]
  /** What the ignore files suppressed in the documents linted so far, and their entries that suppressed nothing. */
  suppressions(): Promise<SuppressionReport>
  /**
   * Redocly's `--generate-ignore-file`: writes the ignore file (the first of `ignoreFiles`, else next to the
   * configuration's `redocly.yaml`, else in `cwd`) with every result of the documents, keeping the entries of other
   * files. Lint with `applyIgnoreFiles: false` first, so results already ignored are written again (as Redocly does).
   */
  generateIgnoreFile(linted: readonly LintedResults[]): Promise<GeneratedIgnoreFile>
}

/**
 * A document a host has already parsed and bundled (design 02 §2.12): the data is read, never modified. Made by hosts:
 * new optional fields are minor, their default keeps the previous behaviour (extension point, design §16.4.8).
 */
export interface HostDocument {
  /** The parsed (and bundled) document. */
  readonly data: unknown
  /** The document's file or URL: the results' `source`, and the source a loaded ruleset's overrides match. */
  readonly source?: string | null
  /** Location of the node at `path`; without it every range is 0:0 and results carry their pointer only. */
  readonly locate?: (path: JsonPath, closest: boolean) => Location | undefined
  /** Parser diagnostics the host wants reported (duplicate keys, YAML errors). */
  readonly diagnostics?: readonly LintResult[]
  /** Object keys at `path` in source order, when the host knows it (Spectral's `alphabetical` needs it). */
  readonly keyOrder?: (path: JsonPath) => readonly string[] | undefined
  /** Inline suppressions the host found in comments, which the data does not carry. */
  readonly directives?: readonly SuppressionDirective[]
}

/** Entries of a host's view (entry id → the pointers it shows): operations, schemas, channels, … */
export type EntryMap = Readonly<Record<string, readonly string[]>>

/** Results per severity. */
export interface SeverityCounts {
  /** Results of severity 0. */
  readonly error: number
  /** Results of severity 1. */
  readonly warn: number
  /** Results of severity 2. */
  readonly info: number
  /** Results of severity 3. */
  readonly hint: number
}

/** Counts of a set of results. */
export interface Counts {
  /** Every result. */
  readonly total: number
  /** Results per severity. */
  readonly bySeverity: SeverityCounts
  /** Results per rule code. */
  readonly byRule: Readonly<Record<string, number>>
}

/** What an overview and a sidebar show: document totals, counts per entry, and the results outside every entry. */
export interface LintSummary {
  /** Counts of every result of the document. */
  readonly document: Counts
  /** Every entry of the map, also those without results. */
  readonly entries: Readonly<Record<string, Counts>>
  /** Counts of `outsideResults`. */
  readonly outside: Counts
  /** Results whose pointer is under no entry (`/tags`, path-level parameters, components no entry names). */
  readonly outsideResults: readonly Result[]
}

/** An operation of a document, the default entries of a summary. */
export interface OperationEntry {
  /** Entry id: the operation's pointer. */
  readonly id: string
  /** RFC 6901 pointer of the operation in the document. */
  readonly pointer: string
  /** `operationId`, the AsyncAPI 3 operation key, or the rpc name. */
  readonly name: string | undefined
  /** OpenAPI: the HTTP method (lower case). */
  readonly method: string | undefined
  /** OpenAPI: the path template. */
  readonly path: string | undefined
}

/**
 * Options of `lintDocument`. One options object (extension point, design §16.4.8): new optional fields are minor, their
 * default keeps the previous behaviour.
 */
export interface EmbedOptions {
  /**
   * The ruleset: one `loadRuleset` loaded, or a built-in ruleset's name (default: the built-in ruleset of the
   * document's format). Files are not read in embed mode.
   */
  readonly ruleset?: LoadedRuleset | string
  /** The entries of the summary (default: the document's operations, by pointer). */
  readonly entries?: EntryMap
  /** Spectral's `ignoreUnknownFormat`. */
  readonly ignoreUnknownFormat?: boolean
  /** Checked between stages; the run yields to the host's event loop there and rejects once aborted. */
  readonly signal?: AbortSignalLike
}

/** Results of a host document, by pointer, with the summary. */
export interface EmbedReport {
  /** Every result, in Spectral's order. */
  readonly results: readonly Result[]
  /** Results by pointer, for placing them on the host's structure. */
  readonly byPointer: ReadonlyMap<string, readonly Result[]>
  /** Counts for the document, per entry and outside every entry. */
  readonly summary: LintSummary
  /** The operations of the document (the default entries). */
  readonly operations: readonly OperationEntry[]
}

/** Options of `lintOperation`: those of `lintDocument` and earlier results. */
export interface OperationOptions extends EmbedOptions {
  /** Results of a full lint of the same document version (CI, a cached run): no lint is run when given. */
  readonly results?: readonly Result[]
}

/** One operation's results: those under it and under the definitions it references. */
export interface OperationReport {
  /** The operation's (or entry's) pointer, as given. */
  readonly pointer: string
  /** The operation's pointer and the pointers of the definitions it references, transitively. */
  readonly pointers: readonly string[]
  /** The results under `pointers`. */
  readonly results: readonly Result[]
  /** `results` by pointer. */
  readonly byPointer: ReadonlyMap<string, readonly Result[]>
  /** Counts of `results`. */
  readonly counts: Counts
}
