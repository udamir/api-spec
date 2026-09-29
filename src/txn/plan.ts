/**
 * Transaction plans (DD §5.7) and materialization of fix-planner edits into file contents.
 */
import { codePointCompare, sha256 } from '../util/canon.ts';
import { classify } from '../layout/tree.ts';
import { rootContextForKind } from '../oas/context.ts';
import type { PlannedChange, GateMode } from '../compare/types.ts';
import type { FileStore, RepoPath } from '../store/store.ts';
import type { FileEdit, FixPlan } from '../lint/registry.ts';
import type { Tree } from '../layout/tree.ts';
import { applyPatchToText } from './astPatch.ts';

export interface PlanOp {
  id: string;
  action: 'create' | 'update' | 'rename' | 'move' | 'delete';
  files: { path: RepoPath; beforeSha?: string; afterSha?: string }[];
  resolves: string[];
  planned: PlannedChange[];
}

export interface TxnPlan {
  gate: GateMode | 'none';
  inputs: Map<RepoPath, string>;
  ops: PlanOp[];
  /** final content of every touched file (null = delete) */
  writes: Map<RepoPath, string | null>;
  newNames: string[];
}

/** Root YAML context of a repository path in a tree. */
export function rootContextOfPath(tree: Tree, path: RepoPath): string {
  return rootContextForKind(classify(tree.relOf(path), tree.manifest.layout.templates).kind);
}

/** Apply edits in order on top of the store contents (patches go through the AST, like `apicli patch`). */
export async function materialize(tree: Tree, store: FileStore, edits: FileEdit[], into = new Map<RepoPath, string | null>()): Promise<Map<RepoPath, string | null>> {
  const current = async (p: RepoPath): Promise<string | undefined> => {
    if (into.has(p)) return into.get(p) ?? undefined;
    const b = await store.read(p);
    return b ? Buffer.from(b).toString('utf8') : undefined;
  };
  for (const e of edits) {
    if (e.kind === 'write') into.set(e.file, e.content);
    else if (e.kind === 'delete') into.set(e.file, null);
    else {
      const text = await current(e.file);
      if (text === undefined) throw new Error(`patch target does not exist: ${e.file}`);
      into.set(e.file, applyPatchToText(text, rootContextOfPath(tree, e.file), e.ops));
    }
  }
  return into;
}

export function touchedFiles(p: FixPlan): { writes: Set<RepoPath>; patches: Set<RepoPath> } {
  const writes = new Set<RepoPath>();
  const patches = new Set<RepoPath>();
  for (const e of p.edits) (e.kind === 'patch' ? patches : writes).add(e.file);
  return { writes, patches };
}

/** Drop plans that would overwrite a file another plan already edits (they run in a later fix). */
export function compatiblePlans(plans: FixPlan[]): { accepted: FixPlan[]; deferred: FixPlan[] } {
  const written = new Set<RepoPath>();
  const patched = new Set<RepoPath>();
  const accepted: FixPlan[] = [];
  const deferred: FixPlan[] = [];
  for (const p of plans) {
    const t = touchedFiles(p);
    const clash = [...t.writes].some((f) => written.has(f) || patched.has(f)) || [...t.patches].some((f) => written.has(f));
    if (clash) { deferred.push(p); continue; }
    accepted.push(p);
    for (const f of t.writes) written.add(f);
    for (const f of t.patches) patched.add(f);
  }
  return { accepted, deferred };
}

/** Build the transaction plan: materialized writes, op records with before/after hashes, inputs of the whole tree. */
export async function buildTxnPlan(tree: Tree, store: FileStore, plans: FixPlan[], gate: GateMode | 'none'): Promise<TxnPlan> {
  const writes = new Map<RepoPath, string | null>();
  for (const p of plans) await materialize(tree, store, p.edits, writes);
  const inputs = new Map<RepoPath, string>();
  for (const f of tree.files.values()) inputs.set(f.path, f.sha256);
  const ops: PlanOp[] = plans.map((p, i) => {
    const files = [...new Set(p.edits.map((e) => e.file))].sort(codePointCompare).map((path) => {
      const before = tree.file(path)?.sha256;
      const after = writes.get(path);
      return { path, ...(before ? { beforeSha: before } : {}), ...(after !== null && after !== undefined ? { afterSha: sha256(after) } : {}) };
    });
    return { id: `op-${String(i + 1).padStart(4, '0')}`, action: p.action, files, resolves: p.resolves, planned: p.planned };
  });
  // drop no-op writes
  for (const [path, content] of [...writes]) {
    const f = tree.file(path);
    if (content !== null && f && f.text === content) writes.delete(path);
  }
  return { gate, inputs, ops, writes, newNames: plans.flatMap((p) => p.newNames ?? []) };
}
