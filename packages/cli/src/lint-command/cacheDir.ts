// Where the caches live: Node's compile cache for the linter's modules and the JavaScript and TypeScript modules of
// rulesets (design 02 §2.11; read from the raw arguments before anything else is imported, so the cache covers every
// module the command loads), and the result cache of the linter's library (design 02 §2.10). Both are per linter
// version and keyed by content, so an edited document or ruleset or an upgrade never reads a stale entry.

import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const valueOf = (argv: readonly string[], name: string): string | undefined => {
  const index = argv.findIndex((arg) => arg === `--${name}` || arg.startsWith(`--${name}=`));
  const arg = argv[index];
  if (arg === undefined) return undefined;
  return arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[index + 1];
};

const OFF = new Set(['--no-cache', '--cache=false', '--noCache']);

type Env = Readonly<Record<string, string | undefined>>;

/**
 * An environment variable of the linter: `ASPEC_LINT_<name>`, else the legacy `FAST_LINT_<name>` (the linter's name
 * before it moved into aspec), read when the new one is unset.
 */
export const lintEnv = (env: Env, name: string): string | undefined =>
  env[`ASPEC_LINT_${name}`] ?? env[`FAST_LINT_${name}`];

/**
 * The cache directory: `dir` (`--cache-dir` or `--cache-location`), else `ASPEC_LINT_CACHE_DIR` (`FAST_LINT_CACHE_DIR`),
 * else aspec's cache directory with a `lint` subfolder: `.aspec/cache/lint` in an aspec tree (a working directory with
 * `aspec.yaml`), `node_modules/.cache/aspec/lint` when the working directory has `node_modules`, else `aspec/lint` in
 * the temporary directory. The compile cache is its `<version>/compile`, the result cache its `<version>/results`.
 */
export const cacheBase = (dir: string | undefined, env: Env, cwd: string): string =>
  resolve(cwd, dir ?? lintEnv(env, 'CACHE_DIR') ?? defaultCache(cwd));

const defaultCache = (cwd: string): string => {
  if (existsSync(join(cwd, 'aspec.yaml'))) return join(cwd, '.aspec', 'cache', 'lint');
  const local = join(cwd, 'node_modules');
  return existsSync(local) ? join(local, '.cache', 'aspec', 'lint') : join(tmpdir(), 'aspec', 'lint');
};

const DIR_NAMES = ['cache-dir', 'cacheDir', 'cache-location', 'cacheLocation'];

/** The compile cache directory (`<cache>/<version>/compile`); undefined with `--no-cache` or `ASPEC_LINT_CACHE=0`. */
export const compileCacheDirectory = (
  argv: readonly string[],
  env: Env,
  cwd: string,
  version: string,
): string | undefined => {
  if (argv.some((arg) => OFF.has(arg)) || lintEnv(env, 'CACHE') === '0') return undefined;
  const dir = DIR_NAMES.map((name) => valueOf(argv, name)).find((value) => value !== undefined);
  return join(cacheBase(dir, env, cwd), version, 'compile');
};

/** The cache directory the result cache is kept under; undefined with `--no-cache` or `ASPEC_LINT_CACHE=0`. */
export const resultCacheBase = (
  settings: { readonly cache: boolean; readonly cacheDir: string | undefined },
  env: Env,
  cwd: string,
): string | undefined =>
  settings.cache && lintEnv(env, 'CACHE') !== '0' ? cacheBase(settings.cacheDir, env, cwd) : undefined;
