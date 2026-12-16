// What the loader reads: files, directories, npm packages and JavaScript modules. Every access goes through `LoaderIO`,
// so hosts and tests can replace it.

import { readdir, readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { getProp } from "../core/index.ts"

/** Imports a JavaScript or TypeScript module and returns its default export (`module.exports` for CommonJS). */
export type ModuleImporter = (file: string) => Promise<unknown>

export interface LoaderIO {
  /** Reads a ruleset file as text. */
  readonly readFile: (file: string) => Promise<string>
  /** Resolves an npm package (or a file inside one) from a directory, as `require.resolve` does; undefined if absent. */
  readonly resolvePackage: (specifier: string, directory: string) => string | undefined
  /** Imports a rule module. */
  readonly importModule: ModuleImporter
  /** The names in a directory (`aspec-lint.yaml` extends a directory of rule files); undefined for anything else. */
  readonly listDirectory: (path: string) => Promise<readonly string[] | undefined>
}

const readText = (file: string): Promise<string> => readFile(file, "utf8")

const resolvePackage = (specifier: string, directory: string): string | undefined => {
  try {
    return createRequire(join(directory, "noop.js")).resolve(specifier)
  } catch {
    return undefined
  }
}

/** The default importer: the module imported by its file URL, its default export (`module.exports` for CommonJS). */
export const moduleImporter: ModuleImporter = async (file) => {
  const module: unknown = await import(pathToFileURL(file).href)
  return getProp(module, "default")
}

const listDirectory = async (path: string): Promise<readonly string[] | undefined> => {
  try {
    return await readdir(path)
  } catch {
    return undefined
  }
}

export const defaultIO: LoaderIO = {
  readFile: readText,
  resolvePackage,
  importModule: moduleImporter,
  listDirectory,
}
