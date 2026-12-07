// Shared contracts of every `@api-spec/lint` package. Types only: no runtime code lives in this file.

import type { AdapterFacts } from "./graphql-types.ts"

/** One step of a JSON path: an object key or an array index. */
export type Segment = string | number

/** A path into a JSON document, from the root. */
export type JsonPath = readonly Segment[]

/** Severity as Spectral numbers it: 0 error, 1 warn, 2 info, 3 hint. */
export type SeverityNumber = 0 | 1 | 2 | 3

/** A severity, or -1 for a rule that is switched off. */
export type SeverityOrOff = SeverityNumber | -1

/**
 * What a run reads of an `AbortSignal` (the platform's `AbortSignal` is one): declared here so that the published
 * declarations need neither Node's nor the DOM's types.
 */
export interface AbortSignalLike {
  /** True once the signal is aborted: the run then rejects with `AspecLintError("aborted")`. */
  readonly aborted: boolean
  /** The abort reason, when the signal carries one. */
  readonly reason?: unknown
  /** Registers a listener called when the signal aborts (`lintFiles` closes its worker processes there). */
  addEventListener(type: "abort", listener: () => void, options?: { readonly once?: boolean }): void
}

/** A text encoding of documents read from files (Node's `BufferEncoding`). */
export type TextEncoding =
  | "ascii"
  | "utf8"
  | "utf-8"
  | "utf16le"
  | "utf-16le"
  | "ucs2"
  | "ucs-2"
  | "base64"
  | "base64url"
  | "latin1"
  | "binary"
  | "hex"

/** A position in a text: 0-based line and character (UTF-16 code units). */
export interface Position {
  /** 0-based line. */
  readonly line: number
  /** 0-based character in the line, in UTF-16 code units. */
  readonly character: number
}

/** A range in a text; `end` is exclusive. */
export interface Range {
  /** The first position of the range. */
  readonly start: Position
  /** The position after the range (exclusive). */
  readonly end: Position
}

/** A range in a named source. A located node can live in another file than the entry document. */
export interface Location {
  /** The file or URL the range is in; `null` for a source-less document (linted from text without a name). */
  readonly source: string | null
  /** The range in that source's text. */
  readonly range: Range
}

/** A value a problem's value may have been meant as: a name, or an enum value of a schema (JSON scalars). */
export type Suggestion = string | number | boolean | null

/**
 * One lint result. The members up to `range` are Spectral's `IRuleResult`, so Spectral's formatters and consumers
 * read these results unchanged; the optional members after it carry `@api-spec/lint` metadata. New optional members are
 * minor (extension point, design §16.4.8).
 */
export interface LintResult {
  /** The rule's id as the configuration names it (`parser` for parser diagnostics). */
  readonly code: string
  /** The message for people, placeholders filled in. */
  readonly message: string
  /** The path of the problem's node in the document `source` names (Spectral's convention). */
  readonly path: JsonPath
  /** 0 error, 1 warn, 2 info, 3 hint. */
  readonly severity: SeverityNumber
  /** The file or URL the problem is written in; absent for a source-less document. */
  readonly source?: string
  /** The range in `source`'s text the problem is located at (0:0 when the host knows no positions). */
  readonly range: Range
  /** The rule's documentation page, when the rule or the ruleset names one. */
  readonly documentationUrl?: string
  /** `range` is the range of the key of the member at `path` (Redocly's `reportOnKey`; design 13 F2). */
  readonly onKey?: boolean
  /** The `$ref` site the problem's node was reached through (Redocly's `from`; design 13 F6). */
  readonly from?: RelatedLocation
  /** Further locations of the problem (Redocly's several locations, SARIF `relatedLocations`; design 13 F6). */
  readonly related?: readonly RelatedLocation[]
  /** Values the problem's value may have been meant as (Redocly's `suggest`, its "Did you mean" lines). */
  readonly suggest?: readonly Suggestion[]
  /**
   * The canonical id of the catalog rule that reported it, when it differs from `code` (design 14 §14.2: `code` is the
   * id the configuration used; baselines and suppressions match by the canonical id).
   */
  readonly canonical?: string
}

/** A location a result refers to besides its own: a path in a source with its range (design 13 F6). */
export interface RelatedLocation {
  /** The file or URL the location is in; absent for a source-less document. */
  readonly source?: string
  /** The path of the location in its source. */
  readonly path: JsonPath
  /** The range of the location in `source`'s text. */
  readonly range: Range
  /** `range` is the range of the key of the member at `path`. */
  readonly onKey?: boolean
  /** What the location adds to the problem (Redocly's message of a further location). */
  readonly message?: string
}

/**
 * A document format: a predicate on the document data with a display name. This is Spectral's `Format` shape, so
 * formats exported by `@api-spec/lint-compat` can be passed wherever Spectral expects one.
 */
export type Format = ((document: unknown, source?: string | null) => boolean) & { readonly displayName: string }

/** The API style a format belongs to. */
export type FormatFamily = "openapi" | "asyncapi" | "protoapi" | "graphapi" | "json-schema" | "arazzo" | "unknown"

/** What parsing found besides the data, so later stages do not walk the document again (design P5). */
export interface DocumentIndex {
  /** False when the document has no `$ref` member at all, so resolution can be skipped. */
  readonly hasRefs: boolean
}

/**
 * An inline suppression written in a source (a `// buf:lint:ignore RULE` comment, vacuum's `x-lint-ignore` member):
 * results of `rules` (every rule when empty) at `path`, and below it when `cascade`, are suppressed. Rule names may
 * be aliases (buf rule IDs).
 */
export interface SuppressionDirective {
  /** Where the directive applies. */
  readonly path: JsonPath
  /** The rule names or aliases it suppresses; empty: every rule. */
  readonly rules: readonly string[]
  /** Results below `path` are suppressed too. */
  readonly cascade: boolean
}

/** A parsed input document, as every adapter returns it. */
export interface ParsedDocument {
  readonly source: string | null
  readonly data: unknown
  /** Parser and build diagnostics; parser ones use code `parser` and Spectral's wording. */
  readonly diagnostics: readonly LintResult[]
  readonly index: DocumentIndex
  /** Location of the node at `path`; with `closest`, of its deepest existing ancestor. */
  locate(path: JsonPath, closest: boolean): Location | undefined
  /**
   * Location of the key of the object member at `path`; with `closest`, of the key of its deepest existing ancestor.
   * Undefined for the root and array items (they have no key) and when the parser does not know it (design 13 F2).
   */
  locateKey?(path: JsonPath, closest: boolean): Location | undefined
  /** Object keys at `path` in source order, when the parser knows it (Spectral's `alphabetical` needs it). */
  keyOrder?(path: JsonPath): readonly string[] | undefined
  /** Suppressions written in comments, which the data does not carry. */
  readonly directives?: readonly SuppressionDirective[]
  /**
   * The Spectral parser whose data, diagnostics and ranges a text document reproduces. Spectral's `Yaml` parser drops
   * the `closest` argument of `getRangeForJsonPath`, so Spectral-identical ranges come from
   * `locate(path, parser !== "yaml")`. Absent for documents that are not JSON or YAML text (ProtoAPI).
   */
  readonly parser?: "json" | "yaml"
  /**
   * For a document built from several files of which only some are linted (a protobuf module and its imports, D-08):
   * true for a result source in one of the document's own files. Absent: every source is the document's own.
   */
  isOwnSource?(source: string | null | undefined): boolean
  /**
   * What the document's adapter recorded beyond the data, by API family (a GraphQL schema's syntax tree, design
   * §16.6.7), built on first use; absent for documents without such facts.
   */
  readonly adapterFacts?: Partial<AdapterFacts>
}

/** Reads the text of a file or URL that another document references. */
export interface ReadFile {
  (uri: string): Promise<string>
}
