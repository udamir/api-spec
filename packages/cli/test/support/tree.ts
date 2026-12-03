/**
 * Tree builders and fixture trees for tests.
 *
 * - `memoryStore(files)`, `buildTree(files, layout?)` / `memoryTree`: a store or a tree from an inline file map
 *   (repository path → text).
 * - `fixtureFiles(name)`: every file of `test/fixtures/<name>/` as such a map (`orders/shared`, `orders/isolated`).
 * - `ordersSource()`: the source OpenAPI 3.1 document both orders trees were imported from (AD §8.5, in 3.1 form).
 * - `ordersTree(mode)`: the AD §8.5 example tree in shared or isolated mode: header, `v1.0` + `BASELINE` entries,
 *   `x-aspec-versions`, `#/v1.0` fragments, the root index, `aspec.yaml` and an empty `migrations/`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTree, type Layout, type Tree } from '../../src/layout/index.ts';
import { MemoryStore } from '../../src/store/index.ts';
import { isJsonObject, type JsonObject } from '../../src/util/index.ts';
import { parseYaml } from '../../src/yaml/index.ts';

export const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));

export type FileMap = Readonly<Record<string, string>>;

/** A writable in-memory store holding these files. */
export function memoryStore(files: FileMap): MemoryStore {
  return new MemoryStore(files);
}

/** A tree loaded from an inline file map. */
export async function buildTree(files: FileMap, layout?: Layout): Promise<Tree> {
  return loadTree(memoryStore(files), layout === undefined ? {} : { layout });
}

function walk(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Every file under `test/fixtures/<name>/` keyed by its path relative to that folder. */
export function fixtureFiles(name: string): FileMap {
  const root = join(FIXTURES, name);
  const out: Record<string, string> = {};
  for (const path of walk(root).sort()) out[relative(root, path).split(sep).join('/')] = readFileSync(path, 'utf8');
  return out;
}

/** A tree loaded from an inline file map (alias of `buildTree`). */
export const memoryTree = buildTree;

/** The orders source document (OpenAPI 3.1). */
export function ordersSource(): JsonObject {
  const parsed = parseYaml(readFileSync(join(FIXTURES, 'orders/source.openapi.yaml'), 'utf8'));
  if (!parsed.ok || !isJsonObject(parsed.value)) throw new Error('orders source does not parse');
  return parsed.value;
}

export type SharingMode = 'shared' | 'isolated';

/** The files of the orders tree in one sharing mode. */
export function ordersFiles(mode: SharingMode): FileMap {
  return fixtureFiles(`orders/${mode}`);
}

/** The orders tree in one sharing mode, loaded. */
export async function ordersTree(mode: SharingMode): Promise<Tree> {
  return buildTree(ordersFiles(mode));
}
