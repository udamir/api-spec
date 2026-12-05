// Types of `fast-lint migrate` (STATUS stage M): vendor configurations (`.spectral.*`, `redocly.yaml`, a vacuum
// ruleset, their ignore files) turned into a `fast-lint.yaml`. Types only.

import type { LoadOptions } from "../load.ts"

/** The vendor a configuration file is written for. */
export type MigrationDialect = "spectral" | "redocly" | "vacuum" | "eslint"

export interface MigrateOptions {
  /** The directory the vendor files are found in and the `fast-lint.yaml` is written for (default `process.cwd()`). */
  readonly cwd?: string
  /**
   * The vendor configuration to migrate: `auto` (default) takes the files given, else the `.spectral.*` file and the
   * `redocly.yaml` of `cwd`; a vendor name takes only that vendor's file (vacuum rulesets are never discovered: give
   * the file).
   */
  readonly from?: MigrationDialect | "auto"
  /** The vendor configuration files (relative to `cwd`); default: found in `cwd`. */
  readonly files?: readonly string[]
  /**
   * Ignore files the configuration names (relative to `cwd`; vacuum's `--ignore-file`); default: the
   * `.redocly.lint-ignore.yaml` next to each `redocly.yaml` migrated, when it exists.
   */
  readonly ignoreFiles?: readonly string[]
  /**
   * False (default): the `fast-lint.yaml` imports the vendor files with their dialect, so results stay the vendor
   * configuration's. True: every catalog rule the configuration enables that has a native implementation for all of
   * its enabled format versions is set by its canonical id (native profile, the vendor's behaviour kept as options);
   * the import keeps the rest (custom rules, vendor-only checks) with the vendor's semantics.
   */
  readonly native?: boolean
  /** Write the `fast-lint.yaml` (refused when one exists, unless `overwrite`). Default false: only return it. */
  readonly write?: boolean
  readonly overwrite?: boolean
  /** Options of the loader for the vendor files (IO, catalog, implementations). */
  readonly loader?: LoadOptions
}

/** A vendor file the configuration imports. */
export interface MigrationSource {
  readonly file: string
  readonly dialect: MigrationDialect
}

interface RuleMigrationBase {
  /** The canonical id. */
  readonly rule: string
  /** The vendor ids the configuration enables it by. */
  readonly vendorIds: readonly string[]
  readonly dialect: MigrationDialect
}

/** A catalog rule `--native` sets in `fast-lint.yaml`. */
export interface NativeRuleMigration extends RuleMigrationBase {
  readonly native: true
  /** The native setting written. */
  readonly setting: { readonly severity: string; readonly options?: Readonly<Record<string, unknown>> }
  /** What changes against the vendor's rule: result code, message, behaviour, location, versions. */
  readonly differences: readonly string[]
}

/** A catalog rule `--native` leaves to the vendor file. */
export interface VendorRuleMigration extends RuleMigrationBase {
  readonly native: false
  /** Why the rule stays with the vendor. */
  readonly reason: string
}

/** What `--native` did with one catalog rule the vendor configuration enables. */
export type RuleMigration = NativeRuleMigration | VendorRuleMigration

/** A rule outside the catalog, kept with its vendor's semantics. */
export interface CustomRuleMigration {
  readonly name: string
  readonly file: string
  /** The custom (non-core) functions its checks call, kept as they are. */
  readonly functions: readonly string[]
}

export interface MigrationResult {
  /** Where the configuration goes: `fast-lint.yaml` in `cwd`. */
  readonly file: string
  /** The configuration as data. */
  readonly config: Readonly<Record<string, unknown>>
  /** The configuration as YAML text, with a header comment. */
  readonly text: string
  readonly sources: readonly MigrationSource[]
  /** The ignore files it names (absolute). */
  readonly ignoreFiles: readonly string[]
  /** `--native`: every catalog rule the vendor configuration enables, set natively or left to the vendor. */
  readonly rules: readonly RuleMigration[]
  readonly custom: readonly CustomRuleMigration[]
  /** One-line notes (merge differences, what was not migrated). */
  readonly notes: readonly string[]
  /** True when the file was written. */
  readonly written: boolean
}
