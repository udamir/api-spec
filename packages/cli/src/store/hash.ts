/** Content hashes and digests of file sets, plus bounded-concurrency bulk reads. */
import { createHash } from 'node:crypto';
import { codePointCompare, sha256, type Sha256 } from '../util/index.ts';
import type { FileEntry, FileStore } from './types.ts';

/** Reads kept in flight by `readAll` (the POC measured 64 as the knee on APFS, E-27). */
export const READ_CONCURRENCY = 64;

/** The git blob id (SHA-1) of content, equal to `git hash-object`. */
export function gitBlobId(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

/** Digest of a file set: SHA-256 of `<path>\t<sha256>\n` lines in code-point order of path (AD §14.2 source digest). */
export function digestFiles(files: Iterable<FileEntry>): Sha256 {
  const lines = [...files]
    .map((file) => ({ path: file.path, hash: sha256(file.bytes) }))
    .sort((a, b) => codePointCompare(a.path, b.path))
    .map((line) => `${line.path}\t${line.hash}\n`);
  return sha256(lines.join(''));
}

/** Maps with at most `limit` calls in flight; results keep input order. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) results[index] = await fn(item);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/** Reads many files with bounded concurrency; missing files are left out. */
export async function readAll(
  store: FileStore,
  paths: readonly string[],
  limit = READ_CONCURRENCY,
): Promise<FileEntry[]> {
  const contents = await mapLimit(paths, limit, async (path) => ({ path, bytes: await store.read(path) }));
  return contents.flatMap((entry) => (entry.bytes === undefined ? [] : [{ path: entry.path, bytes: entry.bytes }]));
}

/** Digest of the files of a store under `prefix` (or of the listed paths). */
export async function storeDigest(store: FileStore, paths?: readonly string[]): Promise<Sha256> {
  return digestFiles(await readAll(store, paths ?? (await store.list())));
}
