// Loads a JavaScript or TypeScript ruleset or function module with the hook installed: its package becomes a scope of
// the hook, the module is required (CommonJS, or ES modules through `require(esm)`; a module with top-level await is
// imported) and its default export returned as Spectral's bundler would see it.

import { existsSync, realpathSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { pathToFileURL } from "node:url"
import { addHookScope, installSpectralHooks } from "./hook/install.ts"
import { lintModules } from "./lint-modules.ts"
import { spectralModules } from "./modules.ts"

/** The nearest directory with a `package.json` above `file`, else the file's directory. */
export const packageRoot = (file: string): string => {
  let directory = dirname(file)
  for (;;) {
    if (existsSync(join(directory, "package.json"))) return directory
    const parent = dirname(directory)
    if (parent === directory) return dirname(file)
    directory = parent
  }
}

const isNamespace = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && Object.prototype.toString.call(value) === "[object Module]"

/** The default export: an ES module's `default`, a CommonJS `module.exports` (its `default` with `__esModule`). */
export const defaultExport = (module: unknown): unknown => {
  if (isNamespace(module)) return module["default"]
  if (
    typeof module === "object" &&
    module !== null &&
    Reflect.get(module, "__esModule") === true &&
    "default" in module
  )
    return Reflect.get(module, "default")
  return module
}

const isAsyncModuleError = (error: unknown): boolean =>
  error instanceof Error && Reflect.get(error, "code") === "ERR_REQUIRE_ASYNC_MODULE"

const load = async (file: string): Promise<unknown> => {
  try {
    return createRequire(file)(file)
  } catch (error) {
    if (!isAsyncModuleError(error)) throw error
    return import(pathToFileURL(file).href)
  }
}

/**
 * Imports a ruleset, function or rule module with `@stoplight/spectral-*`, `@api-spec/lint/rule` and `@api-spec/lint/compat`
 * mapped to the facades; its default export.
 */
export const importModule = async (file: string): Promise<unknown> => {
  installSpectralHooks({ ...spectralModules, ...lintModules })
  // module URLs name real paths (`/private/var/…` for `/var/…` on macOS)
  addHookScope(packageRoot(realpathSync(file)))
  return defaultExport(await load(file))
}
