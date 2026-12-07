// Shared helpers of the release scripts (`pnpm release:version`, `release:check`, `release:publish`; see RELEASING.md).

import { execFileSync, type ExecFileSyncOptions } from "node:child_process"
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import semver from "semver"

export const ROOT = resolve(import.meta.dirname, "..", "..")

export interface PublicPackage {
  readonly name: string
  /** The package directory, relative to the repository root. */
  readonly dir: string
}

/** The published packages, released together with one version, in dependency order. */
export const PUBLIC: readonly PublicPackage[] = [
  { name: "@api-spec/jv", dir: "packages/jv" },
  { name: "@api-spec/yaml", dir: "packages/yaml" },
  { name: "@api-spec/lint", dir: "packages/lint" },
  { name: "@api-spec/cli", dir: "packages/cli" },
]

/** `--filter` arguments selecting the published packages. */
export const FILTERS: readonly string[] = PUBLIC.flatMap((pkg) => ["--filter", pkg.name])

export const readJson = <T = Record<string, unknown>>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T

/** Runs a command from the repository root with inherited output; throws on a non-zero exit. */
export const run = (command: string, args: readonly string[], options: ExecFileSyncOptions = {}): void => {
  console.log(`$ ${[command, ...args].join(" ")}`)
  execFileSync(command, args, { cwd: ROOT, stdio: "inherit", ...options })
}

/** Runs a command and returns its standard output. */
export const output = (command: string, args: readonly string[], options: ExecFileSyncOptions = {}): string =>
  execFileSync(command, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], ...options }).toString()

export const fail = (message: string): never => {
  throw new Error(message)
}

/** Runs a script's main function: a failure prints its message and exits with 1. */
export const runMain = (main: () => void): void => {
  try {
    main()
  } catch (error) {
    console.error(`\nrelease: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}

/** Refuses a working tree with changes (tracked or untracked, ignored files aside). */
export const assertCleanTree = (when: string): void => {
  const status = output("git", ["status", "--porcelain"]).trim()
  if (status !== "") fail(`the working tree is not clean ${when}:\n${status}`)
}

/** The one version of the published packages; refuses differing or invalid versions. */
export const lockstepVersion = (): string => {
  const versions = PUBLIC.map((pkg) => readJson<{ version: string }>(join(ROOT, pkg.dir, "package.json")).version)
  if (new Set(versions).size !== 1)
    fail(`the published packages differ in version: ${PUBLIC.map((p, i) => `${p.name}@${versions[i]}`).join(", ")}`)
  const version = versions[0] ?? ""
  if (semver.valid(version) !== version) fail(`${version} is not a semantic version`)
  return version
}

/** `next` for a prerelease version (`1.0.0-rc.1`), `latest` otherwise. */
export const distTag = (version: string): "next" | "latest" => (semver.prerelease(version) ? "next" : "latest")

/** The names of the private workspace packages (bundled into a published package, never published). */
export const privatePackages = (): string[] => {
  const projects = JSON.parse(output("pnpm", ["ls", "-r", "--depth", "-1", "--json"])) as {
    name?: string
    private?: boolean
  }[]
  return projects.filter((p) => p.private === true && p.name !== undefined).map((p) => p.name ?? "")
}
