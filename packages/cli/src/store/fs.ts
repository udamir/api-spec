/**
 * The file-system store, bounded by a root: no path may leave it, directly or through a symbolic link. Listing skips
 * `.git`, does not descend into linked folders and lists a linked file only when its target is inside the root.
 * Writes are atomic (temporary file, then rename).
 */
import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { AspecError, codePointCompare } from '../util/index.ts';
import { mapLimit, READ_CONCURRENCY } from './hash.ts';
import { checkRepoPath, parentOf, underPrefix } from './path.ts';
import type { WritableStore } from './types.ts';

const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(['.git']);

function errorCode(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

/** Runs `operation`; a missing file (ENOENT, ENOTDIR, EISDIR) becomes `undefined`. */
async function orMissing<T>(operation: () => Promise<T>): Promise<T | undefined> {
  try {
    return await operation();
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(errorCode(error) ?? '')) return undefined;
    throw error;
  }
}

export class FsStore implements WritableStore {
  readonly kind = 'fs';
  /** Absolute root directory as given */
  readonly root: string;
  #realRoot: Promise<string> | undefined;

  constructor(root: string) {
    this.root = root;
  }

  async list(prefix = ''): Promise<readonly string[]> {
    const inside = underPrefix(prefix);
    const start = prefix.replace(/\/$/, '');
    if (start !== '' && !(await this.#folderInside(start))) return [];
    const files: string[] = [];
    let level = [start];
    while (level.length > 0) {
      const found = await mapLimit(level, READ_CONCURRENCY, (folder) => this.#entries(folder));
      level = found.flatMap((entries) => entries.folders);
      files.push(...found.flatMap((entries) => entries.files));
    }
    return files.filter(inside).sort(codePointCompare);
  }

  async read(path: string): Promise<Uint8Array | undefined> {
    const real = await orMissing(() => realpath(this.#absolute(checkRepoPath(path))));
    if (real === undefined) return undefined;
    await this.#assertInside(real, path);
    const bytes = await orMissing(() => readFile(real));
    return bytes === undefined ? undefined : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  async write(path: string, content: string | Uint8Array): Promise<void> {
    const target = this.#absolute(checkRepoPath(path));
    const folder = this.#absolute(parentOf(path));
    await mkdir(folder, { recursive: true });
    await this.#assertInside(await realpath(folder), path);
    const temporary = `${target}.aspec-tmp-${process.pid}`;
    await writeFile(temporary, content);
    await rename(temporary, target);
  }

  async remove(path: string): Promise<void> {
    const folder = await orMissing(() => realpath(this.#absolute(parentOf(checkRepoPath(path)))));
    if (folder === undefined) return;
    await this.#assertInside(folder, path);
    await rm(this.#absolute(path), { force: true });
  }

  /** Whether a folder exists and really is inside the root (it may be reached through a link). */
  async #folderInside(folder: string): Promise<boolean> {
    const real = await orMissing(() => realpath(this.#absolute(folder)));
    if (real === undefined) return false;
    await this.#assertInside(real, folder);
    return true;
  }

  #absolute(path: string): string {
    return path === '' ? this.root : join(this.root, ...path.split('/'));
  }

  async #assertInside(real: string, path: string): Promise<void> {
    this.#realRoot ??= realpath(this.root);
    const root = await this.#realRoot;
    if (real === root || real.startsWith(`${root}${sep}`)) return;
    throw new AspecError('config', { rule: 'RT-004', template: 'symlink-outside-root', actual: path });
  }

  async #entries(folder: string): Promise<{ folders: string[]; files: string[] }> {
    const entries = (await orMissing(() => readdir(this.#absolute(folder), { withFileTypes: true }))) ?? [];
    const named = entries.map((entry) => ({ entry, path: folder === '' ? entry.name : `${folder}/${entry.name}` }));
    const folders = named.filter(({ entry }) => entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name));
    const links = named.filter(({ entry }) => entry.isSymbolicLink());
    const linkedFiles = await mapLimit(links, READ_CONCURRENCY, (link) => this.#linkedFile(link.path));
    return {
      folders: folders.map(({ path }) => path),
      files: [...named.filter(({ entry }) => entry.isFile()).map(({ path }) => path), ...linkedFiles.flat()],
    };
  }

  /** `[path]` when a symbolic link leads to a file inside the root, else `[]`. */
  async #linkedFile(path: string): Promise<string[]> {
    const real = await orMissing(() => realpath(this.#absolute(path)));
    if (real === undefined) return [];
    try {
      await this.#assertInside(real, path);
    } catch {
      return [];
    }
    return (await stat(real)).isFile() ? [path] : [];
  }
}
