// A parsed YAML (or JSON) text: the syntax tree and its errors, the data with its diagnostics and key order, and
// the locations of paths, each as Spectral's `Yaml` parser (`@stoplight/yaml` 4.3.0 over `@stoplight/yaml-ast-parser`
// 0.0.50, merge keys on, duplicate keys reported) gives them.

import { YamlLocator } from "./locate.ts"
import type { Span } from "./locate.ts"
import { load } from "./load.ts"
import type { YamlNode } from "./node.ts"
import { keysOf } from "./ordered.ts"
import { SelfReferences } from "./self-reference.ts"
import type { YamlError } from "./state.ts"
import { YamlWalker } from "./walk.ts"
import type { YamlDiagnostic } from "./walk.ts"

/** A path into the data: map keys and sequence indexes. */
export type Path = readonly (string | number)[]

/** A parsed text. Offsets are UTF-16 code units of the text without a leading byte order mark. */
export interface YamlDocument {
  /** The first document's syntax tree (undefined for a text without a document). */
  readonly root: YamlNode | undefined
  /** Syntax errors and warnings of every document in the text, as yaml-ast-parser reports them. */
  readonly errors: readonly YamlError[]
  /**
   * The data of the first document: plain objects and arrays, merge keys applied, the last of duplicate keys
   * winning. Aliases share their value (each anchor is expanded once per name), so the data is a DAG: treat it as
   * read-only.
   */
  readonly data: unknown
  /** Duplicate keys and keys that are not strings, in document order. */
  readonly diagnostics: readonly YamlDiagnostic[]
  /** True when a `$ref` key exists. */
  readonly hasRefs: boolean
  /** Nodes of the data read as a tree, an alias counted once per use: what a copying parser would build. */
  readonly size: number
  /** The deepest nesting of maps and sequences in the data read as a tree (0 for a scalar, 1 for a flat map). */
  readonly depth: number
  /** The keys of an object of `data` in source order (integer-like keys included), or undefined for a non-object. */
  keys(value: unknown): readonly string[] | undefined
  /**
   * The offsets of the node at `path`: a container value starts after its key's colon and ends where its last child
   * ends. With `closest`, a missing path gives its deepest existing ancestor.
   */
  locate(path: Path, closest: boolean): Span | undefined
  /** The offsets of the key of the member at `path` (none for the root and sequence items). */
  locateKey(path: Path, closest: boolean): Span | undefined
}

/** The start of the second line (`@stoplight/yaml`'s line map entry 0), or the text length + 1 for one line. */
const secondLine = (text: string): number => {
  const end = text.indexOf("\n")
  return end === -1 ? text.length + 1 : end + 1
}

/**
 * Parses a YAML or JSON text. No depth limit: the parser, the data walk and the locations use explicit stacks. An
 * alias that expands into itself (only through an alias carrying an anchor) throws `AliasCycleError`.
 */
export const parse = (text: string): YamlDocument => {
  const { root, errors } = load(text)
  const self = new SelfReferences(root)
  const walker = new YamlWalker(root, self)
  const data = walker.value(root)
  let locator: YamlLocator | undefined
  const located = (): YamlLocator => (locator ??= new YamlLocator(root, secondLine(text), self))
  return {
    root: typeof root === "object" && root !== null ? root : undefined,
    errors,
    data,
    diagnostics: walker.diagnostics,
    hasRefs: walker.hasRefs,
    size: walker.size,
    depth: walker.depth,
    keys: (value) => keysOf(value, walker.orders),
    locate: (path, closest) => located().span(path, closest),
    locateKey: (path, closest) => located().keySpan(path, closest),
  }
}
