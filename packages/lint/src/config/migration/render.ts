// The `aspec-lint.yaml` text of a migration: a header comment, then the configuration, written by `@api-spec/yaml`.

import { stringify } from "@api-spec/yaml"

/** An entry of a list: a string, or members (an import entry with its dialect). */
export type MigrationEntry = string | Readonly<Record<string, string>>

/** A configuration as `aspec lint migrate` writes it: lists (`import`, `ignoreFiles`). */
export type MigrationConfig = Readonly<Record<string, readonly MigrationEntry[]>>

/** The configuration as YAML: `header` lines as a comment above it, then each member. */
export const renderConfig = (config: MigrationConfig, header: readonly string[]): string =>
  stringify(config, {
    comments: [{ path: [], placement: "before", text: header.map((line) => ` ${line}`).join("\n") }],
  })
