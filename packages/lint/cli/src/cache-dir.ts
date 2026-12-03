// Where the caches live: Node's compile cache for fast-lint's modules and the JavaScript and TypeScript modules of
// rulesets (design 02 §2.11; read from the raw arguments before anything else is imported, so the cache covers every
// module the command loads), and the result cache of the `fast-lint` library (design 02 §2.10). Both are per fast-lint
// version and keyed by content, so an edited document or ruleset or an upgrade never reads a stale entry.

import { existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const valueOf = (argv: readonly string[], name: string): string | undefined => {
  const index = argv.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`))
  const arg = argv[index]
  if (arg === undefined) return undefined
  return arg.includes("=") ? arg.slice(arg.indexOf("=") + 1) : argv[index + 1]
}

const OFF = new Set(["--no-cache", "--cache=false", "--noCache"])

type Env = Readonly<Record<string, string | undefined>>

/**
 * The cache directory: `dir` (`--cache-dir` or `--cache-location`), else `FAST_LINT_CACHE_DIR`, else
 * `node_modules/.cache/fast-lint` when the working directory has `node_modules`, else `fast-lint` in the temporary
 * directory. The compile cache is its `<version>/compile`, the result cache its `<version>/results`.
 */
export const cacheBase = (dir: string | undefined, env: Env, cwd: string): string => {
  const local = join(cwd, "node_modules")
  const base =
    dir ??
    env["FAST_LINT_CACHE_DIR"] ??
    (existsSync(local) ? join(local, ".cache", "fast-lint") : join(tmpdir(), "fast-lint"))
  return resolve(cwd, base)
}

const DIR_NAMES = ["cache-dir", "cacheDir", "cache-location", "cacheLocation"]

/** The compile cache directory (`<cache>/<version>/compile`); undefined with `--no-cache` or `FAST_LINT_CACHE=0`. */
export const compileCacheDirectory = (
  argv: readonly string[],
  env: Env,
  cwd: string,
  version: string,
): string | undefined => {
  if (argv.some((arg) => OFF.has(arg)) || env["FAST_LINT_CACHE"] === "0") return undefined
  const dir = DIR_NAMES.map((name) => valueOf(argv, name)).find((value) => value !== undefined)
  return join(cacheBase(dir, env, cwd), version, "compile")
}

/** The cache directory the result cache is kept under; undefined with `--no-cache` or `FAST_LINT_CACHE=0`. */
export const resultCacheBase = (
  settings: { readonly cache: boolean; readonly cacheDir: string | undefined },
  env: Env,
  cwd: string,
): string | undefined =>
  settings.cache && env["FAST_LINT_CACHE"] !== "0" ? cacheBase(settings.cacheDir, env, cwd) : undefined
