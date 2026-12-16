// A loaded configuration: the compiled ruleset, the files it was read from, the rulesets per document and the tool
// configurations it runs beside its own rules. Types only.

import type { Ruleset } from "../core/index.ts"
import type { ToolConfig, ToolRuleSetting } from "../vendors/index.ts"

export interface LoadedRuleset {
  /** The configuration file (`null` for a ruleset compiled from memory). */
  readonly source: string | null
  /** The files read to build the ruleset (configuration files and rule modules), for cache keys. */
  readonly files: readonly string[]
  /** @internal True when the configuration sets rules per document, so `forSource` can give different rulesets. */
  readonly hasOverrides: boolean
  /** @internal The ruleset with no per-document setting applied. */
  readonly ruleset: Ruleset
  /**
   * @internal The ruleset for a document: the settings of the APIs and overrides `source` belongs to applied
   * (`referenced`: the documents its bundle read).
   */
  forSource(source: string | null, referenced?: readonly string[]): Ruleset
  /**
   * @internal The ignore files the configuration names (`ignoreFiles`, absolute): they replace the ones found in the
   * working directory. Absent: the configuration names none.
   */
  readonly ignoreFiles?: readonly string[]
  /** @internal The external tools the configuration runs beside its own rules. */
  readonly tools?: readonly ToolConfig[]
  /** @internal Every setting of `apis` and `overrides` the extended tools take (checked once when they load). */
  readonly scopedToolSettings?: readonly ToolRuleSetting[]
  /**
   * @internal The settings of `apis` and `overrides` the extended tools take for a document, with a key naming the
   * scopes they come from; undefined when there are none.
   */
  toolSettingsFor?(source: string | null): ToolSettings | undefined
}

/** The tool settings of a document's scopes, and a key naming those scopes (the same key gives the same settings). */
export interface ToolSettings {
  readonly key: string
  readonly settings: readonly ToolRuleSetting[]
}
