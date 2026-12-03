// Where the compile cache lives (design 02 §2.11: Node's compile cache for fast-lint's modules and the JavaScript and
// TypeScript modules of rulesets). Read from the raw arguments before anything else is imported, so the cache covers
// every module the command loads. Node keys each entry by the module's contents (and its own version), and the
// directory is per fast-lint version, so an edited ruleset or an upgrade never reads a stale entry.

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

/**
 * The compile cache directory: `--cache-dir`, else `FAST_LINT_CACHE_DIR`, else `node_modules/.cache/fast-lint` when
 * the working directory has `node_modules`, else `fast-lint` in the temporary directory; then `<version>/compile`.
 * Undefined with `--no-cache` or `FAST_LINT_CACHE=0`.
 */
export const compileCacheDirectory = (
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  cwd: string,
  version: string,
): string | undefined => {
  if (argv.some((arg) => OFF.has(arg)) || env["FAST_LINT_CACHE"] === "0") return undefined
  const local = join(cwd, "node_modules")
  const base =
    valueOf(argv, "cache-dir") ??
    valueOf(argv, "cacheDir") ??
    env["FAST_LINT_CACHE_DIR"] ??
    (existsSync(local) ? join(local, ".cache", "fast-lint") : join(tmpdir(), "fast-lint"))
  return join(resolve(cwd, base), version, "compile")
}
