// What the keyword preparers need from the compiler (an interface, so the preparers do not import the compiler).

import type { Vocab } from "../core/constants.ts"
import type { Raw, SNode } from "./node.ts"

export interface Factory {
  readonly vocab: Vocab
  /** OpenAPI 2.0: `x-nullable: true` means `nullable: true`. */
  readonly oas2: boolean
  /** Formats are checked (false while schemas are validated against meta-schemas). */
  readonly assertFormats: boolean
  /** The prepared node of a raw subschema (cached by identity). */
  node(raw: unknown): SNode
  /** A subschema of a schema map or list (`properties`, `allOf`, …): `null` there is a compile issue. */
  member(raw: unknown): SNode
  /** A compiled regular expression (`u` flag per options), or the SyntaxError message. */
  regex(source: string): RegExp | string
  /** A `$ref` next to other keywords, applied with them (`refSiblings: "apply"`); `null` when siblings are ignored. */
  appliedRef(raw: Raw): SNode | null
  /** The dynamic anchor is known when a `$dynamicRef` written in `site` compiles. */
  anchorKnown(site: Raw, anchor: string): boolean
  /** The `discriminator` keyword selects the `anyOf`/`oneOf` branch (`discriminator` parameter). */
  readonly discriminator: boolean
  /** True when the raw schema has a keyword with rules besides `except`. */
  hasRules(raw: Raw, except?: string): boolean
  /** The raw target of a reference written in `site`, or `undefined`. */
  targetRaw(site: Raw, ref: string): unknown
  /** A value of the document as the validator reads it (a document overlay's object for a replaced one). */
  view(value: unknown): unknown
}

/** `raw[key]` when it is a number. */
export const numberAt = (raw: Raw, key: string): number | undefined => {
  const value = raw[key]
  return typeof value === "number" ? value : undefined
}

/** True when any of `keys` is defined in `raw` (a keyword group is used). */
export const hasAny = (raw: Raw, keys: readonly string[]): boolean => {
  for (const key of keys) if (raw[key] !== undefined) return true
  return false
}
