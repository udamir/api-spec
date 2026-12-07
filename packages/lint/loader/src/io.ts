// What the loader reads: files, npm packages, JavaScript modules and (only when allowed) remote rulesets. Every
// access goes through `LoaderIO`, so hosts and tests can replace it.

import { readdir, readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { join } from "node:path"
import { AspecLintError } from "@api-spec/lint-core"

/** Imports a JavaScript or TypeScript module and returns its default export (`module.exports` for CommonJS). */
export type ModuleImporter = (file: string) => Promise<unknown>

export interface LoaderIO {
  /** Reads a ruleset file as text. */
  readonly readFile: (file: string) => Promise<string>
  /** Resolves an npm package (or a file inside one) from a directory, as `require.resolve` does; undefined if absent. */
  readonly resolvePackage: (specifier: string, directory: string) => string | undefined
  /** Imports a ruleset or function module. */
  readonly importModule: ModuleImporter
  /** Fetches a remote ruleset (only called for hosts in `allowRemote`). */
  readonly fetchText: (url: string) => Promise<{ readonly text: string; readonly contentType: string | null }>
  /** The names in a directory (`fast-lint.yaml` extends a directory of rule files); undefined for anything else. */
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

/**
 * The default importer: `@api-spec/lint-compat`'s, loaded on first use (only rulesets with JavaScript need it), which
 * maps `@stoplight/spectral-*` imports to its facades.
 */
export const compatImporter: ModuleImporter = async (file) => (await import("@api-spec/lint-compat")).importModule(file)

const fetchText = async (url: string): Promise<{ text: string; contentType: string | null }> => {
  const response = await fetch(url)
  if (!response.ok)
    throw new AspecLintError("ruleset-not-found", `Could not read ruleset at ${url}: ${response.status}`)
  return { text: await response.text(), contentType: response.headers.get("content-type") }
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
  importModule: compatImporter,
  fetchText,
  listDirectory,
}
