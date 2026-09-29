/**
 * Sync gate (HLD §3.3 "Gate", DD §6.13.9; M-62). Track D3.
 *
 * On the effective models: Δ = diff(m(B), m(T)) is the upstream change. Every edit between m(O) and m(R) must be an
 * edit of Δ (same identity path and value), and every edit of Δ must hold in m(R) (R agrees with T there), except at
 * identity paths affected by an open conflict (the paths where R with conflicts at `current` differs from R with
 * conflicts at `incoming`). Pinning must not change the upstream model: m(T) equals m(T0) except schema names.
 */
import { canonicalJson, codePointCompare } from '../../util/canon.ts';
import { MemoryStore } from '../../store/store.ts';
import { loadTree } from '../../layout/tree.ts';
import { compareInputFromTree } from '../../compare/fromTree.ts';
import { buildModel, type FullModel } from '../../compare/model.ts';
import { diffModels } from '../../compare/classify.ts';
import { materializeBindings } from '../split.ts';
import type { ModelEdit } from '../../compare/types.ts';
import type { FileMap } from './side.ts';

export interface SyncGateDifference { kind: 'unplanned-change' | 'upstream-change-missing' | 'pinning-changed-model'; identityPath: string; detail?: unknown }
export interface SyncGateResult { ok: boolean; mode: 'sync'; differences: SyncGateDifference[]; ms: number; counts: { upstream: number; applied: number; excused: number } }

export async function modelOf(files: FileMap): Promise<FullModel> {
  const tree = await loadTree(new MemoryStore(Object.fromEntries(files)));
  const ci = compareInputFromTree(tree);
  materializeBindings(tree, ci.doc);
  return buildModel(ci.doc, { origins: ci.origins });
}

const overlaps = (a: string, b: string) => a === b || a.startsWith(b + '/') || b.startsWith(a + '/') || a.startsWith(b + '[') || b.startsWith(a + '[');
const key = (e: ModelEdit) => `${e.identityPath}\u0000${e.action}\u0000${canonicalJson(e.after ?? null)}`;

export async function syncGate(sides: { B: FileMap; O: FileMap; T0: FileMap; T: FileMap; Rc: FileMap; Ri: FileMap }): Promise<SyncGateResult> {
  const t0 = performance.now();
  const [mB, mO, mT0, mT, mRc, mRi] = await Promise.all([sides.B, sides.O, sides.T0, sides.T, sides.Rc, sides.Ri].map(modelOf));
  const differences: SyncGateDifference[] = [];
  const delta = diffModels(mB!, mT!);
  const excused = diffModels(mRc!, mRi!).map((e) => e.identityPath);
  const isExcused = (p: string) => excused.some((x) => overlaps(p, x));
  const deltaKeys = new Set(delta.map(key));
  // 1. every change of the tree is an upstream change
  const changes = diffModels(mO!, mRc!);
  let excusedCount = 0;
  for (const e of changes) {
    if (deltaKeys.has(key(e))) continue;
    if (isExcused(e.identityPath)) { excusedCount++; continue; }
    differences.push({ kind: 'unplanned-change', identityPath: e.identityPath, detail: { action: e.action, before: e.before, after: e.after } });
  }
  // 2. every upstream change holds in R (R agrees with T), unless in conflict
  const rVsT = diffModels(mT!, mRc!).map((e) => e.identityPath);
  const tree = new Set(diffModels(mB!, mO!).map((e) => e.identityPath));
  for (const e of delta) {
    if (isExcused(e.identityPath)) continue;
    const bad = rVsT.filter((p) => overlaps(p, e.identityPath) && !(tree.has(p) && p !== e.identityPath));
    if (bad.length) {
      differences.push({ kind: 'upstream-change-missing', identityPath: e.identityPath, detail: { action: e.action, after: e.after, differsAt: bad.slice(0, 3) } });
    }
  }
  // 3. pinning keeps the upstream model (names aside)
  for (const e of diffModels(mT0!, mT!)) {
    if (e.identityPath.startsWith('#names/') || /\/operationId$/.test(e.identityPath)) continue; // pinned names and folders
    differences.push({ kind: 'pinning-changed-model', identityPath: e.identityPath, detail: { action: e.action } });
  }
  differences.sort((a, b) => codePointCompare(a.identityPath, b.identityPath));
  return { ok: differences.length === 0, mode: 'sync', differences, ms: performance.now() - t0, counts: { upstream: delta.length, applied: changes.length - excusedCount, excused: excusedCount } };
}
