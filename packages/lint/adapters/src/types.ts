// Public types of the adapters. Types only.

import type { ParsedDocument } from "@api-spec/lint-core"

/** Which Spectral parser a text document reproduces. */
export type SpectralParser = "yaml" | "json"

/** A parsed JSON or YAML document. */
export interface TextDocument extends ParsedDocument {
  /**
   * The Spectral parser whose data, diagnostics and ranges this document reproduces: `yaml` (`@stoplight/yaml`, used by
   * Spectral's CLI for every linted file) or `json` (`@stoplight/json`, used for referenced `.json` files). Spectral's
   * `Yaml` parser drops the `closest` argument of `getRangeForJsonPath`, so Spectral-identical ranges come from
   * `locate(path, parser === "json")`.
   */
  readonly parser: SpectralParser
  /**
   * Nodes of `data` read as a tree, with an alias counted once per use: what Spectral would materialize. Aliases share
   * their value here, so a YAML alias bomb is small in memory, but this number shows its expanded size (review R-11).
   */
  readonly nodeCount: number
}
