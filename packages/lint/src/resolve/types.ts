// Public contracts of the resolver. Types only.

import type {
  JsonPath,
  LintResult,
  ParsedDocument,
  ReadFile,
  UnresolvedReference,
  WrittenReference,
} from "../core/index.ts"

/** How `bundle` reads, parses and confines the documents an entry document references. */
export interface BundleOptions {
  /** Reads a referenced file or URL; a rejection becomes an `unresolved-reference` result with the error's message. */
  readonly readFile: ReadFile
  /** Parses a referenced document (the adapters package); its diagnostics join the bundle's diagnostics. */
  readonly parse: (text: string, uri: string) => ParsedDocument
  /** Directory file references are confined to. Default: the entry document's directory; none for a source-less entry. */
  readonly root?: string
  /** Hosts (`api.example.com` or `api.example.com:8443`) remote references may be fetched from. Default: none. */
  readonly allowRemote?: readonly string[]
  /**
   * `"follow"` (default): references are read and followed. `"ignore"`: `$ref` members are plain data, nothing is read
   * or followed and no `unresolved-reference` is reported.
   */
  readonly references?: "follow" | "ignore"
}

/** Where a node of the bundle is written: a source (`null` for a source-less entry) and a path in it. */
export interface Origin {
  readonly source: string | null
  readonly path: JsonPath
}

/** A `$ref` object of the entry, where it is written: the path of the object and its reference text. */
export interface ReferenceSite {
  readonly location: readonly string[]
  readonly ref: string
}

/** One API unit as one document whose references are all local. */
export interface Bundle {
  /** The entry document as parsed. */
  readonly entry: ParsedDocument
  /**
   * The bundled document: content of other files hoisted into the format's containers (or inlined where none
   * exists). `locate` maps through the bundle source map to the origin file; `diagnostics` holds the parser
   * diagnostics of every file read (the entry's first) and the reference diagnostics. A document without references
   * to other files is its own bundle (no copy).
   */
  readonly document: ParsedDocument
  /** True when content of other files was merged into `document`. */
  readonly bundled: boolean
  /** Every document read, keyed by document id (the URI given to `readFile`); the entry first. */
  readonly sources: ReadonlyMap<string, ParsedDocument>
  /** Document ids that were probed but could not be read: negative dependencies of a cache key. */
  readonly missing: readonly string[]
  /** The `unresolved-reference` results, one per failed `$ref` site, also part of `document.diagnostics`. */
  readonly referenceErrors: readonly LintResult[]
  /**
   * Every reference that cannot be resolved, one per referencing site (not de-duplicated), at the object holding the
   * `$ref` in the file it is written in, with the `unresolved-reference` message.
   */
  readonly unresolved: readonly UnresolvedReference[]
  /** Where the node at a bundle path is written. A node that replaced a `$ref` maps to that `$ref`. */
  origin(path: JsonPath): Origin
  /** The bundle has `$ref`s that are followed (false: none, or references are ignored). */
  readonly hasReferences: boolean
  /**
   * Every `$ref` object of a bundle of one file, where it is written, as the reference graph found them while bundling;
   * undefined for a bundle with content of other files (its sites are found by a scan).
   */
  referenceSites(): readonly ReferenceSite[] | undefined
  /**
   * The `$ref` as written at the node of a bundle path: for a reference the bundle rewrote (an external `$ref` now a
   * bundle pointer) or replaced by its content (an inlined target, an alias slot), the text before bundling, its file
   * and the path of the object that holds it there; undefined where no `$ref` is written.
   */
  writtenRef(path: JsonPath): WrittenReference | undefined
}
