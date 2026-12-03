/**
 * A transaction fixture: an old tree and the changes that turn it into a new tree (an update, a create in a new folder,
 * a delete that empties a folder), and a reader of a directory's files for "old or new, never a mix" assertions.
 */
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { StagedChange } from '../../src/txn/index.ts';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

export const OLD_TREE: Readonly<Record<string, string>> = {
  'openapi.yaml': 'openapi: 3.1.0\n',
  'schemas/A.yaml': 'a: 1\n',
  'types/T.yaml': 't: 1\n',
};

export const NEW_TREE: Readonly<Record<string, string>> = {
  'openapi.yaml': 'openapi: 3.1.0\ninfo: {}\n',
  'schemas/A.yaml': 'a: 1\n',
  'api/orders/new.yaml': 'x: 1\n',
};

export const CRASH_CHANGES: readonly StagedChange[] = [
  { path: 'api/orders/new.yaml', bytes: encode('x: 1\n') },
  { path: 'openapi.yaml', bytes: encode('openapi: 3.1.0\ninfo: {}\n') },
  { path: 'types/T.yaml', bytes: null },
];

/** Writes a file map under a directory. */
export async function writeTree(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

async function walk(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map(async (entry) => (entry.isDirectory() ? walk(join(folder, entry.name)) : [join(folder, entry.name)])),
  );
  return nested.flat();
}

/** Every file under a directory except the `.aspec/` folder, as a file map. */
export async function readTree(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const path of (await walk(root)).sort()) {
    const name = relative(root, path).split(sep).join('/');
    if (!name.startsWith('.aspec/')) out[name] = await readFile(path, 'utf8');
  }
  return out;
}

/** The folders under a directory (to check that emptied folders are removed). */
export async function folders(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}
