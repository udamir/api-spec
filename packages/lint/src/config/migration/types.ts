// Types of `aspec lint migrate`: tool configuration files imported by an `aspec-lint.yaml`. Types only.

import type { LoaderIO } from "../io.ts"

/** The dialect a configuration file is imported with. */
export type MigrationDialect = "spectral" | "redocly" | "vacuum"

/** The tool a configuration file's name tells; undefined when the name does not. */
export type NameTool = (file: string) => string | undefined

export interface MigrateOptions {
  /** The directory the files are found in and the `aspec-lint.yaml` is written for (default `process.cwd()`). */
  readonly cwd?: string
  /**
   * The configuration to migrate: `auto` (default) takes the files given, else the tool configuration files of `cwd`
   * as discovery finds them; a dialect takes only that dialect's file (a dialect discovery never finds needs the file).
   */
  readonly from?: MigrationDialect | "auto"
  /** The configuration files (relative to `cwd`); default: found in `cwd`. */
  readonly files?: readonly string[]
  /** Ignore files of the linter's own format the configuration names (relative to `cwd`); default: none. */
  readonly ignoreFiles?: readonly string[]
  /** Write the `aspec-lint.yaml` (refused when one exists, unless `overwrite`). Default false: only return it. */
  readonly write?: boolean
  readonly overwrite?: boolean
  /** @internal File access (default: Node's file system). */
  readonly io?: Partial<LoaderIO>
}

/** A configuration file the `aspec-lint.yaml` imports. */
export interface MigrationSource {
  readonly file: string
  readonly dialect: MigrationDialect
}

export interface MigrationResult {
  /** Where the configuration goes: `aspec-lint.yaml` in `cwd`. */
  readonly file: string
  /** The configuration as data. */
  readonly config: Readonly<Record<string, unknown>>
  /** The configuration as YAML text, with a header comment. */
  readonly text: string
  readonly sources: readonly MigrationSource[]
  /** The ignore files it names (absolute). */
  readonly ignoreFiles: readonly string[]
  /** True when the file was written. */
  readonly written: boolean
}
