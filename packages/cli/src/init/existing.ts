/**
 * Step 0 of the pipeline (AD §8.1): `init` runs once. A repository that already has a tree (the manifest, the root,
 * the inventory, or any file in the endpoint folder, `schemas/`, `types/`, `examples/`, `securitySchemes/` or
 * `migrations/`) is refused with IT-006; there is no `--force`.
 */
import { FIXED_FOLDERS, INVENTORY_FILE, MANIFEST_FILE, MIGRATIONS_FOLDER, ROOT_FILE } from '../layout/index.ts';
import type { Finding } from '../report/index.ts';
import type { FileStore } from '../store/index.ts';
import { initFinding } from './findings.ts';

/** The files that make a tree exist (the first one found in each place). */
export async function existingTree(store: FileStore, apiFolder: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const file of [MANIFEST_FILE, ROOT_FILE, INVENTORY_FILE])
    if ((await store.read(file)) !== undefined) found.push(file);
  for (const folder of [apiFolder, ...Object.values(FIXED_FOLDERS), MIGRATIONS_FOLDER]) {
    const [first] = await store.list(folder);
    if (first !== undefined) found.push(first);
  }
  return found;
}

/** IT-006 when a tree exists. */
export async function treeExistsFindings(store: FileStore, apiFolder: string): Promise<readonly Finding[]> {
  const found = await existingTree(store, apiFolder);
  const [first] = found;
  return first === undefined ? [] : [initFinding('IT-006', { template: 'exists', file: first, actual: [...found] })];
}
