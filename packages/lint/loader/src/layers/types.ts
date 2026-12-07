// Types of configuration layers (design 14 §14.5, D-55): each configuration file compiles to a layer of catalog cell
// settings plus the IR rules it brings (implementations of its cells and custom rules). Types only.

import type { Format, LocationOverride, ParserOptions, Rule } from "@api-spec/lint-core"
import type { Cell, CellSetting, Dialect, Setting } from "@api-spec/lint-rulesets"

/** One layer as it applies to one document. */
export interface LayerView {
  /** Equal keys of a layer give equal views (merged rulesets are cached by the keys of their layers' views). */
  readonly key: string
  /** Catalog cell settings, at most one per cell. */
  readonly cells: readonly CellSetting[]
  /** The layer's IR rules by name: implementations of its cells (by display id) and its custom rules. */
  readonly rules: Readonly<Record<string, Rule>>
  /** Names in `rules` that are not catalog rules: added to the merged ruleset under their own names. */
  readonly custom: readonly string[]
  /** The formats the layer's rules know. */
  readonly formats: readonly Format[]
  readonly locationOverrides: readonly LocationOverride[]
  /** The layer's parser options, when it sets them. */
  readonly parserOptions?: ParserOptions | undefined
  /** Whose diagnostics the layer's runs report, when it says (a Redocly configuration's are Redocly's, D-54). */
  readonly diagnostics?: "spectral" | "redocly" | undefined
}

/** A configuration file compiled to a layer. */
export interface Layer {
  /** The configuration file. */
  readonly file: string
  /** How its rule ids resolve (D-65): `native` for `fast-lint.yaml`, else the vendor's dialect. */
  readonly dialect: Dialect
  /** Every file read to build the layer (cache keys). */
  readonly files: readonly string[]
  /** Notes about what the layer does not compile. */
  readonly notes: readonly string[]
  /** True when views differ by document (overrides, `apis`). */
  readonly scoped: boolean
  /** The layer for a document (its `apis` and overrides applied); `source` null: no document. */
  view(source: string | null, referenced: readonly string[]): LayerView
}

/** The setting one layer gives a cell. */
export interface LayerSetting {
  readonly layer: string
  readonly setting: Setting
}

/** How a cell's winner was chosen. */
export type Decision = "single" | "explicit" | "precedence" | "same" | "native"

/** The merge result of one cell (design 14 §14.5 step 7: `config print` shows each cell's winner and the losers). */
export interface MergedCell {
  readonly cell: Cell
  readonly winner: Setting
  readonly decision: Decision
  /** Every layer's setting of the cell, the winner's included, in layer order. */
  readonly settings: readonly LayerSetting[]
}
