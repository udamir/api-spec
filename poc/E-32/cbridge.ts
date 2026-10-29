/** cBridge copy tree (split, paths layout) and its inferred entity tree, shared by E-32, E-33 and the H4 fixture. */
import { FsStore, MemoryStore } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { splitPlanner } from '../../src/split/split.ts';
import { inferEntities, type InferOptions, type InferenceResult } from '../../src/entity/infer/infer.ts';
import { REPO_ROOT } from '../lib.ts';
import { join } from 'node:path';

/** Manifest of the cBridge copy tree: the paths layout of the v1.8 validation, with the one operationId clash fixed. */
export const CBRIDGE_MANIFEST = { name: 'cbridge-client', layout: { style: 'paths', pathsDir: 'paths', stripPathPrefix: '/api' }, split: { operationIds: { 'GET /api/v1/clients/{client_id}/settings/default': 'getClientDefaultSettings' } } };

let copyFiles: Promise<Record<string, string>> | undefined;

/** Files of the copy-based cBridge tree (split of `data/cBridge-client.openapi.yaml`, `--drop-unused`). */
export function cbridgeCopyFiles(): Promise<Record<string, string>> {
  copyFiles ??= (async () => {
    const r = await splitPlanner({ store: new FsStore(join(REPO_ROOT, 'data')), entry: 'cBridge-client.openapi.yaml' }, { root: 'api', dropUnused: true, manifest: CBRIDGE_MANIFEST as never });
    if (r.stopped) throw new Error(`split stopped: ${r.stopped.reason}`);
    return Object.fromEntries(r.files);
  })();
  return copyFiles;
}

export async function cbridgeCopyTree(): Promise<Tree> {
  return loadTree(new MemoryStore(await cbridgeCopyFiles()));
}

const cache = new Map<string, Promise<InferenceResult>>();
/** Inferred entity tree of cBridge (memoized per option set within one test file). */
export function cbridgeInference(opts: InferOptions = {}): Promise<InferenceResult> {
  const k = JSON.stringify(opts);
  let p = cache.get(k);
  if (!p) { p = cbridgeCopyTree().then((t) => inferEntities(t, opts)); cache.set(k, p); }
  return p;
}

export async function treeOfFiles(files: Map<string, string> | Record<string, string>): Promise<Tree> {
  return loadTree(new MemoryStore(files instanceof Map ? Object.fromEntries(files) : files));
}

/** Where the H4 fixture lives (EMD tasks §2.1): the inferred entity tree as files, plus the inference report. */
export const H4_DIR = join(REPO_ROOT, 'test', 'fixtures', 'cbridge-entity');
