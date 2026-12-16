// Places of results beyond their own path: key ranges, related locations, places in the files of a bundle, written
// references, unresolved references and exact suppressions. Types only: no runtime code lives in this file.

import type { JsonPath } from "./types.ts"

/**
 * Which places a rule's results keep beyond their own path. A result at a member that does not exist always keeps the
 * member in its path, with the range of the closest existing node. Authored by rules: new optional fields are minor,
 * their default keeps the previous behaviour.
 */
export interface RuleLocations {
  /** Reports with `onKey` get the range of the key and `onKey: true`. Default: no. */
  readonly keys?: boolean
  /** Results keep the related locations rules report (`from`, `related`). Default: no. */
  readonly related?: boolean
}

/** A place in one of the files of a bundle, not a path of the bundle: the file's source (`null`: source-less). */
export interface FileLocation {
  /** The file (absolute path or URL) as results name their `source`; `null` for a source-less document. */
  readonly source: string | null
  /** The path in that file. */
  readonly path: JsonPath
}

/** A `$ref` as written in its file: `path` is the object that holds the `$ref` member, `ref` its text. */
export interface WrittenReference extends FileLocation {
  readonly ref: string
}

/** A reference that cannot be resolved, at its referencing site: one per site, with the `unresolved-reference` message. */
export interface UnresolvedReference extends WrittenReference {
  readonly message: string
}

/**
 * A suppression at one exact location (an ignore-file entry): results of `rules` (rule names, result codes or aliases;
 * every rule when empty) whose source is `source` and whose path equals `path` (segments compared as strings). Results
 * below `path` are not suppressed. `source` absent: results without a source; `anySource`: results of every source (an
 * ignore file that names no file).
 */
export interface ExactSuppression {
  readonly source?: string
  readonly anySource?: boolean
  readonly path: JsonPath
  readonly rules: readonly string[]
}
