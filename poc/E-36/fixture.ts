/**
 * Fixtures shared by track N's experiments (E-36, E-46 to E-49, E-51, E-61): the harness entity tree with edits, the
 * cBridge entity tree of track M when it exists (`test/fixtures/cbridge-entity/`, H4), and the copy-based twin of a tree.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FsStore, MemoryStore } from '../../src/store/store.ts';
import { loadTree, classifyModel, type Tree } from '../../src/layout/tree.ts';
import { bundleTree, type BundleOptions } from '../../src/bundle/bundle.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { splitPlanner } from '../../src/split/split.ts';
import { REPO_ROOT } from '../lib.ts';

export type Files = Record<string, string>;

/** Serialize a value as the tree file at `api/<rel>` (kind from the path, as the harness does). */
export function put(files: Files, rel: string, value: unknown, root = 'api'): void {
  const kind = rel === 'openapi.yaml' ? 'root' : rel.startsWith('model/') ? classifyModel(rel).kind : rel.startsWith('shared/errors/') ? 'shared-error' : rel.startsWith('shared/enums/') ? 'shared-enum' : rel.startsWith('shared/types/') ? 'shared-type' : rel.includes('/_schemas/') ? 'local-schema' : rel.includes('/_examples/') ? 'local-example' : 'operation';
  files[`${root}/${rel}`] = serializeValue(value, rootContextForKind(kind as never), {});
}

export function entityFiles(edit?: (f: Files) => void): Files {
  const f = entityTreeFiles();
  edit?.(f);
  return f;
}

export async function entityTree(edit?: (f: Files) => void): Promise<Tree> {
  return loadTree(new MemoryStore(entityFiles(edit)));
}

export async function bundleOf(tree: Tree, opts: Partial<BundleOptions> = {}) {
  return bundleTree(tree, { allof: 'keep', ...opts });
}

export const CBRIDGE_H4_DIR = join(REPO_ROOT, 'test', 'fixtures', 'cbridge-entity');
export const CBRIDGE_ENTITY_DIR = join(CBRIDGE_H4_DIR, 'entity');
export const CBRIDGE_COPY_DIR = join(CBRIDGE_H4_DIR, 'copy');

/** The cBridge entity tree (H4, written by track M), or undefined while it does not exist. */
export async function cbridgeEntityTree(): Promise<Tree | undefined> {
  if (!existsSync(join(CBRIDGE_ENTITY_DIR, 'aspec.yaml'))) return undefined;
  return loadTree(new FsStore(CBRIDGE_ENTITY_DIR));
}

/** The cBridge contract as published today (the copy-design bundle, 164 operations). */
export function cbridgeContractText(): string {
  return readFileSync(join(REPO_ROOT, 'data', 'cBridge-client.openapi.yaml'), 'utf8');
}

/** The explicit input the cBridge validation needed (a duplicated operationId in the contract). */
export const CBRIDGE_OPERATION_IDS = { 'GET /api/v1/clients/{client_id}/settings/default': 'getClientDefaultSettings' };

/** The copy-based twin: split a bundled contract with the v1.8 importer and load the tree. */
export async function copyTreeOf(contractText: string, operationIds: Record<string, string> = CBRIDGE_OPERATION_IDS): Promise<Tree> {
  const r = await splitPlanner({ store: new MemoryStore({ 'in/openapi.yaml': contractText }), entry: 'in/openapi.yaml' }, { root: 'api', asOf: '2000-01-01', dropUnused: true, manifest: { split: { operationIds } } as never });
  if (r.stopped) throw new Error(`split stopped: ${r.stopped.rule}`);
  const files: Files = {};
  for (const [p, t] of r.files) files[p] = t;
  return loadTree(new MemoryStore(files));
}

let cbCopy: Promise<Tree> | undefined;
/** The cBridge copy tree: the H4 twin when it exists, else a split of the published contract; memoized per test file. */
export function cbridgeCopyTree(): Promise<Tree> {
  return (cbCopy ??= existsSync(join(CBRIDGE_COPY_DIR, 'aspec.yaml')) ? loadTree(new FsStore(CBRIDGE_COPY_DIR)) : copyTreeOf(cbridgeContractText()));
}
