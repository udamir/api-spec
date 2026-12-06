// Location conventions beyond Spectral's (design 13 §13.8 F1, F2, F4, F6, F7, F8; chapter 14 §14.3 profiles). Types
// only: no runtime code lives in this file.

import type { JsonPath } from "./types.ts"

/**
 * How a rule's results are located. Every member defaults to Spectral's convention (the `spectral` profile), so a rule
 * without `locations` reports as Spectral does; the `redocly` and `native` profiles set them. Authored by rules: new
 * optional fields are minor, their default keeps the previous behaviour (extension point, design §16.4.8).
 */
export interface RuleLocations {
  /**
   * The path of a result at a member that does not exist: `"closest"` (Spectral, D-26) truncates it at the deepest
   * existing node; `"member"` (Redocly, native) keeps the member, while the range stays at the closest node (F1).
   */
  readonly missingMember?: "closest" | "member"
  /** Reports with `onKey` get the range of the key and `onKey: true` (Redocly's `reportOnKey`, F2). Default: no. */
  readonly keys?: boolean
  /** Results keep the related locations rules report (`from`, `related`; F6). Default: no. */
  readonly related?: boolean
}

/** A place in one of the files of a bundle, not a path of the bundle: the file's source (`null`: source-less). */
export interface FileLocation {
  /** The file (absolute path or URL) as results name their `source`; `null` for a source-less document. */
  readonly source: string | null
  /** The path in that file. */
  readonly path: JsonPath
}

/** A `$ref` as written in its file (F4): `path` is the object that holds the `$ref` member, `ref` its text. */
export interface WrittenReference extends FileLocation {
  readonly ref: string
}

/**
 * A reference that cannot be resolved, at its referencing site (F7): one per site, not de-duplicated, with
 * json-ref-resolver's message (`invalid-ref`'s wording).
 */
export interface UnresolvedReference extends WrittenReference {
  readonly message: string
}

/**
 * A suppression at one exact location (an ignore-file entry, F8): results of `rules` (rule names, result codes or
 * aliases; every rule when empty) whose source is `source` and whose path equals `path` (segments compared as
 * strings). Results below `path` are not suppressed. `source` absent: results without a source; `anySource`: results
 * of every source (vacuum's ignore files name no file, D-58).
 */
export interface ExactSuppression {
  readonly source?: string
  readonly anySource?: boolean
  readonly path: JsonPath
  readonly rules: readonly string[]
}
