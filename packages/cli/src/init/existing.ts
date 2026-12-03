/**
 * Step 0 of the pipeline (AD §8.1): `init` runs once. A repository that already has a tree (the manifest, the root,
 * the inventory, or any file in the endpoint folder, `schemas/`, `types/`, `examples/`, `securitySchemes/` or
 * `migrations/`) is refused with IT-006; there is no `--force`. An input contract that is itself the root file
 * (`openapi.yaml` at the repository root, the most common place for a single-file contract) is no tree: it is refused
 * with its own template, which says to move it, instead of a claim that a tree exists.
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

/**
 * IT-006 when a tree exists; `input` is the repository path of the input contract when it is inside the output folder.
 */
export async function treeExistsFindings(
  store: FileStore,
  apiFolder: string,
  input?: string,
): Promise<readonly Finding[]> {
  const found = await existingTree(store, apiFolder);
  const [first] = found;
  if (first === undefined) return [];
  const template = found.length === 1 && first === ROOT_FILE && input === ROOT_FILE ? 'input-at-root' : 'exists';
  return [initFinding('IT-006', { template, file: first, actual: [...found] })];
}
