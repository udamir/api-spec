/**
 * The check cache (AD §11.2 "Cache"): results keyed by the digest of what they are computed from, under
 * `.aspec/cache/<kind>/<key>.json`. The stages that cost most are keyed by the assembled document's digest: the lint
 * engine's problems (`engine`) and the schema validation of values (`values`); their findings are rebuilt from the
 * cached results with the tree's locations, so a cached run gives the same report as `--no-cache`. A key also holds the
 * aspec version, so another build never reads a stale entry. An entry that cannot be read, does not parse or does not
 * have the expected shape is a miss; a failed write is ignored (the cache never changes a result or stops a check).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASPEC_VERSION } from '../report/index.ts';
import { canonicalJson, isJson, sha256, type Json } from '../util/index.ts';

export const CHECK_CACHE_DIR = '.aspec/cache';

export interface CheckCache {
  /** The cached value of `kind` under `key`, or `undefined` */
  read(kind: string, key: string): Json | undefined;
  write(kind: string, key: string, value: Json): void;
}

/** No cache: every result is computed (`--no-cache`, and runs without a repository root). */
export const NO_CACHE: CheckCache = {
  read: () => undefined,
  write: () => undefined,
};

const digests = new WeakMap<object, string>();

/** The key of a result computed from `input` (the aspec version and the kind included). */
export function cacheKey(kind: string, input: Json): string {
  if (typeof input === 'object' && input !== null) {
    const known = digests.get(input);
    if (known !== undefined) return sha256(`${ASPEC_VERSION}\u0000${kind}\u0000${known}`);
    const digest = sha256(canonicalJson(input));
    digests.set(input, digest);
    return sha256(`${ASPEC_VERSION}\u0000${kind}\u0000${digest}`);
  }
  return sha256(`${ASPEC_VERSION}\u0000${kind}\u0000${canonicalJson(input)}`);
}

function parsed(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isJson(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The cache of the repository at `root`, in `.aspec/cache`. */
export function fileCheckCache(root: string): CheckCache {
  const path = (kind: string, key: string): string => join(root, CHECK_CACHE_DIR, kind, `${key}.json`);
  return {
    read(kind, key) {
      try {
        return parsed(readFileSync(path(kind, key), 'utf8'));
      } catch {
        return undefined;
      }
    },
    write(kind, key, value) {
      const target = path(kind, key);
      const staged = `${target}.${process.pid}.tmp`;
      try {
        mkdirSync(join(root, CHECK_CACHE_DIR, kind), { recursive: true });
        writeFileSync(staged, `${canonicalJson(value)}\n`);
        renameSync(staged, target);
      } catch {
        // a cache that cannot be written only costs time
      }
    },
  };
}

/**
 * A result through the cache: the cached value when `accept` takes it, else `compute()`'s, written back as `store`
 * gives it.
 */
export async function cached<T>(
  cache: CheckCache,
  at: { readonly kind: string; readonly input: Json },
  steps: { compute: () => Promise<T> | T; accept: (value: Json) => T | undefined; store: (value: T) => Json },
): Promise<T> {
  const key = cacheKey(at.kind, at.input);
  const hit = cache.read(at.kind, key);
  const accepted = hit === undefined ? undefined : steps.accept(hit);
  if (accepted !== undefined) return accepted;
  const value = await steps.compute();
  cache.write(at.kind, key, steps.store(value));
  return value;
}
