// The migration API of the package entry: `fast-lint migrate`'s module (and the catalog, the native rule ports it
// reads) is loaded only when a migration runs.

import type { MigrationWithRules } from "./index.ts"
import type { MigrateOptions, MigrationResult } from "./types.ts"

/**
 * Turns the vendor configuration of a directory (`.spectral.*`, `redocly.yaml`, a vacuum ruleset given as a file, with
 * their ignore files) into a `fast-lint.yaml`: importing the vendor files (results unchanged) or, with `native`, with
 * every catalog rule a native implementation covers set by its canonical id. Writes it with `write`.
 */
export const migrateConfiguration = async (options: MigrateOptions = {}): Promise<MigrationResult> =>
  (await import("./index.ts")).migrateConfiguration(options)

/** `migrateConfiguration` with the IR rules of each vendor file: the input of `aspec lint convert`. */
export const migrateWithRules = async (options: MigrateOptions = {}): Promise<MigrationWithRules> =>
  (await import("./index.ts")).migrateWithRules(options)
