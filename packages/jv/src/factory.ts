// What the keyword preparers need from the compiler (an interface, so the preparers do not import the compiler).

import type { Vocab } from "./constants.ts"
import type { Raw, SNode } from "./node.ts"

export interface Factory {
  readonly vocab: Vocab
  /** OpenAPI 2.0: `x-nullable: true` means `nullable: true`. */
  readonly oas2: boolean
  /** Ajv checks formats (false while it validates schemas against meta-schemas). */
  readonly assertFormats: boolean
  /** The prepared node of a raw subschema (cached by identity). */
  node(raw: unknown): SNode
  /** A subschema of a schema map or list (`properties`, `allOf`, …): `null` there makes Ajv's compile throw. */
  member(raw: unknown): SNode
  /** A regular expression as Ajv compiles it (`u` flag per options), or the SyntaxError message. */
  regex(source: string): RegExp | string
  /** A `$ref` next to other keywords, applied as Ajv does for standalone schemas; `null` when siblings are ignored. */
  appliedRef(raw: Raw): SNode | null
  /** Ajv knows the dynamic anchor when it compiles a `$dynamicRef` written in `site`. */
  anchorKnown(site: Raw, anchor: string): boolean
  /** Ajv's `discriminator` option (Redocly's fork of the keyword). */
  readonly discriminator: boolean
  /** True when the raw schema has a keyword with rules besides `except` (Ajv's `schemaHasRulesButRef`). */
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

/** True when any of `keys` is defined in `raw` (Ajv's `shouldUseGroup`). */
export const hasAny = (raw: Raw, keys: readonly string[]): boolean => {
  for (const key of keys) if (raw[key] !== undefined) return true
  return false
}
