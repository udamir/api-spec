// Public contracts of the resolver. Types only.

import type {
  DocumentView,
  Format,
  InventoryView,
  JsonPath,
  LintResult,
  ParsedDocument,
  ReadFile,
  UnresolvedReference,
  WrittenReference,
} from "@api-spec/lint-core"
import type { EntryDereference } from "./ref-map.ts"

/** How `bundle` reads, parses and confines the documents an entry document references. */
export interface BundleOptions {
  /** Reads a referenced file or URL; a rejection becomes an `invalid-ref` diagnostic with the error's message. */
  readonly readFile: ReadFile
  /** Parses a referenced document (the adapters package); its diagnostics join the bundle's diagnostics. */
  readonly parse: (text: string, uri: string) => ParsedDocument
  /** Directory file references are confined to. Default: the entry document's directory; none for a source-less entry. */
  readonly root?: string
  /** Hosts (`api.example.com` or `api.example.com:8443`) remote references may be fetched from. Default: none. */
  readonly allowRemote?: readonly string[]
  /**
   * `"follow"` (default): references are read and dereferenced. `"ignore"`: `$ref` members are plain data, nothing is
   * read or dereferenced and no `invalid-ref` is reported (Spectral with a resolver that finds no reference, such as
   * `new Resolver({ getRef: () => undefined })`).
   */
  readonly references?: "follow" | "ignore"
}

/** Where a node of the bundle is written: a source (`null` for a source-less entry) and a path in it. */
export interface Origin {
  readonly source: string | null
  readonly path: JsonPath
}

/** One API unit as one document whose references are all local (design 02 §2.3). */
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
  /** Document ids that were probed but could not be read: negative dependencies of a cache key (review R-05). */
  readonly missing: readonly string[]
  /** `invalid-ref` diagnostics with json-ref-resolver's wording, also part of `document.diagnostics`. */
  readonly referenceErrors: readonly LintResult[]
  /**
   * Every reference that cannot be resolved, one per referencing site (not de-duplicated), at the object holding the
   * `$ref` in the file it is written in, with the `invalid-ref` message (design 13 F7).
   */
  readonly unresolved: readonly UnresolvedReference[]
  /** Where the node at a bundle path is written. A node that replaced a `$ref` maps to that `$ref`. */
  origin(path: JsonPath): Origin
  /** True when the node at a bundle path is written in the entry document (Spectral's scope for unresolved rules). */
  isEntryOrigin(path: JsonPath): boolean
  /**
   * The `$ref` as written at the node of a bundle path: for a reference the bundle rewrote (an external `$ref` now a
   * bundle pointer) or replaced by its content (an inlined target, an alias slot), the text before bundling, its file
   * and the path of the object that holds it there; undefined where no `$ref` is written (design 13 F4).
   */
  writtenRef(path: JsonPath): WrittenReference | undefined
}

/** Where a node is written, as Spectral's `DocumentInventory.findAssociatedItemForPath` maps it. */
export interface InventoryOrigin {
  readonly document: ParsedDocument
  /** Path of the deepest existing node in `document`. */
  readonly path: JsonPath
  /** Requested segments below `path` (Spectral's `missingPropertyPath` is `[...path, ...missing]`). */
  readonly missing: JsonPath
}

/** Unresolved and resolved views of one bundle, with Spectral's origin mapping. */
export interface Inventory {
  readonly bundle: Bundle
  /** The bundle data, as rules on the unresolved tree see it. */
  readonly unresolved: unknown
  /** Spectral's resolved tree, built on first access (cut-mode dereference, design P3). */
  readonly resolved: unknown
  /** True once `resolved` has been built (or the document has no references). */
  readonly isResolved: boolean
  /** The bundle has `$ref`s the dereference replaces (false: none, or references are ignored, so `resolved` is the data). */
  readonly dereferences: boolean
  /**
   * Every `$ref` object of a bundle that is its own entry, where it is written, as the reference graph found them
   * while bundling (no walk); undefined for a bundle with content of other files.
   */
  referenceSites(): readonly { readonly location: readonly string[]; readonly ref: string }[] | undefined
  /** The entry as Spectral's json-ref-resolver dereferences it: its graph node's `refMap`, what it freezes. */
  readonly entryDereference: EntryDereference
  /** Maps a path of the resolved (or unresolved) tree to where its node is written; `null` where Spectral has none. */
  origin(path: JsonPath, resolved: boolean): InventoryOrigin | null
  /**
   * A key of a place of the resolved tree: places with the same key map every relative path below them to the same
   * origin. `undefined` where the origin of a path below the place can depend on more of the place.
   */
  placeKey(path: JsonPath): string | undefined
  /** Spectral's `IDocumentInventory` for rule functions. */
  view(formats?: ReadonlySet<Format> | null): InventoryView
}

export type { DocumentView, EntryDereference, InventoryView }
