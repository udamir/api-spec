// A `aspec-lint.yaml` of one `import:` entry (and `ignoreFiles`): the vendor file loaded by its own front end, as when
// it is given or discovered itself, so its results stay the vendor configuration's (what `aspec lint migrate` writes by
// default). Loaded on first use by the native front end.

import type { LoadedRuleset } from "../definition/compile.ts"
import { importedRuleset } from "../layers/imported.ts"
import { loadRedoclyConfig } from "../redocly/index.ts"
import type { Collected } from "./collect.ts"
import { ignoreFilesOf, type NativeLoadOptions } from "./index.ts"
import { importErrors, importOf } from "./layered.ts"

const remote = (options: NativeLoadOptions) =>
  options.allowRemote === undefined ? {} : { allowRemote: options.allowRemote }

/** The vendor file of an `import:` entry, loaded by its dialect's front end. */
export const loadVendor = async (entry: unknown, root: string, options: NativeLoadOptions): Promise<LoadedRuleset> => {
  const { file, dialect } = importOf(entry, root)
  if (dialect === "spectral") return options.loadSpectral(file)
  const common = {
    io: options.io,
    catalog: await options.catalog(),
    builtins: await options.builtins(),
    implementations: await options.implementations(),
    compat: options.compat,
    ...remote(options),
  }
  if (dialect === "redocly") return loadRedoclyConfig(file, common)
  if (dialect === "vacuum") return (await import("../vacuum/index.ts")).loadVacuumConfig(file, common)
  throw new Error(
    dialect === undefined
      ? `cannot tell the configuration kind of ${file}: write { file, dialect: spectral | redocly | vacuum }`
      : `${dialect} configurations cannot be imported yet`,
  )
}

/** The configuration that only imports one vendor file. */
export const loadSoleImport = async (collected: Collected, options: NativeLoadOptions): Promise<LoadedRuleset> => {
  const { root } = collected
  const entry: unknown = [root.data["import"]].flat()[0]
  try {
    return importedRuleset(root.file, await loadVendor(entry, root.file, options), ignoreFilesOf(root))
  } catch (error) {
    const errors = importErrors(error, { context: root.context, path: ["import", 0] })
    throw new AggregateError(errors, `Invalid aspec lint configuration ${root.file}`, { cause: error })
  }
}
