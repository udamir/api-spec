/**
 * H6 bench grading: the effect of a change on the resolved endpoints (which endpoints changed, were added or removed,
 * and whether the task's effect checks hold), where the change was made (file kinds touched), wrong-scope detection
 * (EMD §10.3: an endpoint task applied to the concept, or the reverse) and the check result. Used for scripted
 * reference runs and for agent runs alike.
 */
import { codePointCompare } from '../../src/util/canon.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { resolvedEndpoints } from '../../src/entity/resolve.ts';
import { runCheck } from '../../src/lint/check.ts';
import { diffStates, stateFromTree, type Prim } from '../../src/change/state.ts';
import type { BenchTask, Resolved } from './tasks.ts';

export interface Grade {
  correct: boolean;
  changed: string[];
  added: string[];
  removed: string[];
  /** expected endpoint effects that did not happen */
  missing: string[];
  /** endpoint effects the task did not ask for */
  extra: string[];
  effectFailures: string[];
  /** 'widened': an endpoint task changed other endpoints too (silent multi-endpoint change); 'narrowed': a concept task left endpoints out */
  wrongScope?: 'widened' | 'narrowed';
  /** tree files changed, by kind */
  locus: Record<string, string[]>;
  /** findings of `check` on the result by level */
  findings: Record<string, number>;
  errorRules: string[];
  prims: number;
  diff: Prim[];
}

const sorted = (xs: Iterable<string>) => [...xs].sort(codePointCompare);

/** Resolved-endpoint difference (a version of `changedEndpoints` that reuses resolved maps). */
export function endpointDelta(a: Resolved, b: Resolved): { changed: string[]; added: string[]; removed: string[] } {
  const changed: string[] = [];
  const added: string[] = [];
  const removed: string[] = [];
  for (const [k, e] of b) { const x = a.get(k); if (!x) added.push(k); else if (x.digest !== e.digest) changed.push(k); }
  for (const k of a.keys()) if (!b.has(k)) removed.push(k);
  return { changed: sorted(changed), added: sorted(added), removed: sorted(removed) };
}

export async function gradeTrees(task: Pick<BenchTask, 'expect' | 'effect' | 'intent'>, before: Tree, after: Tree, beforeResolved?: Resolved): Promise<Grade> {
  const ra = beforeResolved ?? await resolvedEndpoints(before);
  const rb = await resolvedEndpoints(after);
  const d = endpointDelta(ra, rb);
  const exp = task.expect;
  const missing: string[] = [];
  const extra: string[] = [];
  for (const k of ['changed', 'added', 'removed'] as const) {
    for (const e of exp[k]) if (!d[k].includes(e)) missing.push(`${k} ${e}`);
    for (const e of d[k]) if (!exp[k].includes(e)) extra.push(`${k} ${e}`);
  }
  const effectFailures = task.effect(rb, ra);
  const check = await runCheck(after, { noCache: true });
  const findings: Record<string, number> = {};
  for (const f of check.findings) findings[f.level] = (findings[f.level] ?? 0) + 1;
  const errorRules = sorted(new Set(check.findings.filter((f) => f.level === 'E').map((f) => f.rule)));
  const diff = diffStates(stateFromTree(before), stateFromTree(after));
  const locus: Record<string, string[]> = {};
  const sa = stateFromTree(before);
  const sb = stateFromTree(after);
  for (const file of sorted(new Set(diff.map((p) => p.file)))) {
    const kind = (sb.files.get(file) ?? sa.files.get(file))!.kind;
    (locus[kind] ??= []).push(file);
  }
  let wrongScope: Grade['wrongScope'];
  if (task.intent === 'endpoint' && extra.length) wrongScope = 'widened';
  else if (task.intent === 'concept' && missing.length) wrongScope = 'narrowed';
  const correct = !missing.length && !extra.length && !effectFailures.length && !errorRules.length;
  return { correct, ...d, missing, extra, effectFailures, ...(wrongScope ? { wrongScope } : {}), locus, findings, errorRules, prims: diff.length, diff };
}

export async function treeOf(files: Record<string, string>): Promise<Tree> { return loadTree(new MemoryStore(files)); }

/**
 * Does `review` list every endpoint the change reaches? (E-42 / E-52 kill-criterion proxy.) Runs `runReview` on a git
 * sandbox holding `before` as HEAD and `after` as the working tree; route templates are compared with parameter names
 * erased, as review prints them.
 */
export async function reviewCoverage(before: Record<string, string>, after: Record<string, string>, expected: string[]): Promise<{ listed: string[]; missing: string[]; extra: string[]; ms: number }> {
  const { GitSandbox, withEnv } = await import('../../test/harness/gitSandbox.ts');
  const { runReview } = await import('../../src/review/review.ts');
  const s = GitSandbox.create(before);
  try {
    const writes: Record<string, string | null> = {};
    for (const [p, t] of Object.entries(after)) if (before[p] !== t) writes[p] = t;
    for (const p of Object.keys(before)) if (!(p in after)) writes[p] = null;
    s.write(writes);
    const t0 = performance.now();
    const r = await withEnv(s.env, () => runReview({ cwd: s.dir, base: 'HEAD', blobCache: false, check: false }));
    const norm = (x: string) => x.replace(/\{[^}]*\}/g, '{}');
    const listed = sorted(new Set(r.operations.filter((o) => o.status !== 'files-only' && o.route).map((o) => norm(o.route!))));
    const exp = expected.map(norm);
    return { listed, missing: exp.filter((x) => !listed.includes(x)), extra: listed.filter((x) => !exp.includes(x)), ms: Math.round(performance.now() - t0) };
  } finally { s.cleanup(); }
}
