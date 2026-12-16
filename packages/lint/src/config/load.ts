// `loadRuleset(file)`: a native configuration file (`aspec-lint.yaml`, `aspec-lint.json`, the `lint:` section of
// `aspec.yaml`) compiled to the IR of `src/core`, its compiler loaded on first use. Configuration files of other tools
// are not compiled here: their tools read them (`src/vendors`).

import { resolve } from "node:path"
import { AspecLintError } from "../core/index.ts"
import { isNativeConfigFile } from "./discover.ts"
import { defaultIO, type LoaderIO } from "./io.ts"
import type { LoadedRuleset } from "./loaded.ts"
import type { SettingEntry } from "./native/index.ts"

/**
 * Options of loading a configuration file (`loadRuleset`, `LintOptions.loader`). One options object (extension point,
 * design §16.4.8): new optional fields are minor, their default keeps the previous behaviour.
 */
export interface LoadOptions {
  /** @internal File and module access (default: Node's file system and `import()`). */
  readonly io?: Partial<LoaderIO>
}

/**
 * Loads the native configuration `file` (relative to the working directory). A remote file, or a file that is not a
 * native configuration, rejects with `ruleset-invalid`; a configuration with errors rejects with an `AggregateError` of
 * `ConfigError`s.
 */
export const loadRuleset = async (file: string, options: LoadOptions = {}): Promise<LoadedRuleset> => {
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(file))
    throw new AspecLintError("ruleset-invalid", `${file}: remote configurations are not read; pass a local file`)
  const path = resolve(file)
  if (!isNativeConfigFile(path))
    throw new AspecLintError(
      "ruleset-invalid",
      `${path} is not an aspec lint configuration (aspec-lint.yaml, aspec-lint.json, aspec.yaml); another tool's configuration runs through that tool`,
    )
  const { loadNativeConfig } = await import("./native/index.ts")
  return loadNativeConfig(path, { io: { ...defaultIO, ...options.io } })
}

/** Every entry of a loaded native configuration that sets or defines a rule; undefined for any other ruleset. */
export const settingEntries = async (loaded: LoadedRuleset): Promise<SettingEntry[] | undefined> =>
  (await import("./native/index.ts")).settingEntriesOf(loaded)
