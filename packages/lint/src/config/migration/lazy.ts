// The migration API of the package entry: `aspec lint migrate`'s module is loaded only when a migration runs.

import type { MigrateOptions, MigrationResult } from "./types.ts"

/**
 * Turns the tool configuration files of a directory (found as discovery finds them, or given) into an `aspec-lint.yaml`
 * that imports them. Writes it with `write`.
 */
export const migrateConfiguration = async (options: MigrateOptions = {}): Promise<MigrationResult> =>
  (await import("./index.ts")).migrateConfiguration(options)
