/** Fixtures shared by the track R experiments (E-44, E-56 to E-59, E-62): the entity tree as a `TreeState` and edits. */
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { cloneState, stateFromTree, type TreeState } from '../../src/change/state.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind } from '../../src/oas/context.ts';

export const F = {
  core: 'model/CoreSymbol/CoreSymbol.yaml',
  read: 'model/CoreSymbol/views/read.yaml',
  summary: 'model/CoreSymbol/views/summary.yaml',
  create: 'model/CoreSymbol/views/create.yaml',
  update: 'model/CoreSymbol/views/update.yaml',
  examples: 'model/CoreSymbol/examples.yaml',
  schedule: 'model/Schedule/Schedule.yaml',
  scheduleSummary: 'model/Schedule/views/summary.yaml',
  lp: 'model/Lp/Lp.yaml',
  groupEnum: 'shared/enums/SymbolGroupKind.yaml',
  list: 'paths/v1/core/symbols/getApiV1CoreSymbols.yaml',
  listEnvelope: 'paths/v1/core/symbols/_schemas/CoreSymbolList.yaml',
  post: 'paths/v1/core/symbols/postApiV1CoreSymbols.yaml',
  get: 'paths/v1/core/symbols/getApiV1CoreSymbol.yaml',
  put: 'paths/v1/core/symbols/putApiV1CoreSymbol.yaml',
  del: 'paths/v1/core/symbols/deleteApiV1CoreSymbol.yaml',
  schedules: 'paths/v1/schedules/getApiV1Schedules.yaml',
  lps: 'paths/v1/lps/getApiV1Lps.yaml',
  postLps: 'paths/v1/lps/postApiV1Lps.yaml',
};
export const K = {
  get: 'GET /api/v1/core/symbols/{symbol_id}',
  list: 'GET /api/v1/core/symbols',
  post: 'POST /api/v1/core/symbols',
  put: 'PUT /api/v1/core/symbols/{symbol_id}',
  del: 'DELETE /api/v1/core/symbols/{symbol_id}',
};

export async function stateOfFiles(files: Record<string, string>): Promise<TreeState> {
  return stateFromTree(await loadTree(new MemoryStore(files)));
}

export async function baseState(files: Record<string, string> = entityTreeFiles()): Promise<TreeState> {
  return stateOfFiles(files);
}

/** A copy of `s` with `fn` applied to the value of `file` (created as `{}` when missing; return `null` to delete). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function edit(s: TreeState, file: string, fn: (v: any) => unknown): TreeState {
  const c = cloneState(s);
  editInPlace(c, file, fn);
  return c;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function editInPlace(c: TreeState, file: string, fn: (v: any) => unknown): void {
  const f = c.files.get(file);
  const v = f ? f.value : {};
  const r = fn(v);
  if (r === null) { c.files.delete(file); return; }
  const kind = f?.kind ?? (file.startsWith('model/') ? (file.includes('/views/') ? 'entity-view' : file.endsWith('examples.yaml') ? 'entity-examples' : 'entity') : file.includes('/_schemas/') ? 'local-schema' : file.includes('/_examples/') ? 'operation-examples' : 'operation');
  c.files.set(file, { kind, value: r === undefined ? v : r });
}

/** Canonical text of a state file (for byte comparisons). */
export function textOf(s: TreeState, file: string): string | undefined {
  const f = s.files.get(file);
  return f ? serializeValue(f.value, rootContextForKind(f.kind), {}) : undefined;
}

/** Deterministic pseudo-random numbers (LCG). */
export function rng(seed: number): () => number {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 2 ** 32; };
}
