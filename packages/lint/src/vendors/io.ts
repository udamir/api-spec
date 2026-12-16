// What the runners read of the process, and the loading of a tool's packages: every package imported on demand, the
// missing ones collected into one error that names them all, and the installed versions read from the packages' own
// manifests (the key of cached results).

import { execFile } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { codePointCompare, getProp, isString } from "../core/index.ts"
import type { ProcessOutput, ToolId, ToolIO } from "./contract.ts"
import { checkTestedMajor, toolMissing } from "./errors.ts"

const require = createRequire(import.meta.url)

/** The ways to find a file of an installed package: its entry as imported, else its manifest as required. */
const LOCATORS: readonly ((name: string) => string)[] = [
  (name) => fileURLToPath(import.meta.resolve(name)),
  (name) => require.resolve(`${name}/package.json`),
]

/** A file of the installed package; undefined when no locator finds one. */
const fileOf = (name: string): string | undefined => {
  for (const locate of LOCATORS) {
    try {
      return locate(name)
    } catch {
      // not found this way: try the next
    }
  }
  return undefined
}

/** The manifest of an installed package: found from its resolved entry upwards (its exports may hide the manifest). */
const manifestOf = async (name: string): Promise<{ directory: string; data: unknown } | undefined> => {
  const entry = fileOf(name)
  if (entry === undefined) return undefined
  for (let directory = dirname(entry); ; directory = dirname(directory)) {
    try {
      const data: unknown = JSON.parse(await readFile(join(directory, "package.json"), "utf8"))
      if (getProp(data, "name") === name) return { directory, data }
    } catch {
      // no manifest here: look further up
    }
    if (dirname(directory) === directory) return undefined
  }
}

const runProgram = (command: string, args: readonly string[], cwd: string): Promise<ProcessOutput> =>
  new Promise((resolve, reject) => {
    execFile(command, [...args], { cwd, maxBuffer: 1 << 30, encoding: "utf8" }, (error, stdout, stderr) => {
      const code = getProp(error, "code")
      if (error !== null && typeof code !== "number") reject(error)
      else resolve({ code: typeof code === "number" ? code : 0, stdout, stderr })
    })
  })

/** The process: Node's module loader, file system and child processes. */
export const defaultToolIO: ToolIO = {
  importPackage: (specifier) => import(specifier),
  packageVersion: async (name) => {
    const version = getProp((await manifestOf(name))?.data, "version")
    return isString(version) ? version : undefined
  },
  packageDirectory: async (name) => (await manifestOf(name))?.directory,
  readFile: (file) => readFile(file, "utf8"),
  run: runProgram,
}

/** True for the error of an import whose package is not installed. */
const isNotFound = (error: unknown): boolean => {
  const code = getProp(error, "code")
  return code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND"
}

/** A package a runner loads, with the major versions it was tested with. */
export interface ToolPackage {
  readonly name: string
  /** The specifier imported (the package itself, or one of its entries). */
  readonly specifier?: string
  readonly majors: readonly number[]
}

/** The loaded modules of a tool and the versions of its packages. */
export interface LoadedPackages {
  readonly modules: readonly unknown[]
  readonly versions: Readonly<Record<string, string>>
}

/** The versions of `names`, sorted by name (absent ones left out). */
export const versionsOf = async (names: readonly string[], io: ToolIO): Promise<Record<string, string>> => {
  const versions: Record<string, string> = {}
  for (const name of [...names].sort(codePointCompare)) {
    const version = await io.packageVersion(name)
    if (version !== undefined) versions[name] = version
  }
  return versions
}

/**
 * Imports the packages of a tool for the configuration `origin`; rejects with `vendor-missing` naming every package
 * that is not installed. Versions outside the tested majors warn once.
 */
export const loadPackages = async (
  tool: ToolId,
  origin: string,
  packages: readonly ToolPackage[],
  io: ToolIO,
): Promise<LoadedPackages> => {
  const missing: string[] = []
  const modules: unknown[] = []
  for (const item of packages) {
    try {
      modules.push(await io.importPackage(item.specifier ?? item.name))
    } catch (error) {
      if (!isNotFound(error)) throw error
      missing.push(item.name)
    }
  }
  if (missing.length > 0) throw toolMissing(origin, tool, missing)
  const versions = await versionsOf(
    packages.map((item) => item.name),
    io,
  )
  for (const item of packages) {
    const version = versions[item.name]
    if (version !== undefined) checkTestedMajor(item.name, version, item.majors)
  }
  return { modules, versions }
}
