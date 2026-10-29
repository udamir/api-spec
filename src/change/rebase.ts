/**
 * `aspec rebase` (EMD §13.6, tasks E-58 and E-59): move a ticket branch to the current target tip by replaying its
 * delta (src/change/delta.ts) instead of its commits.
 *
 * - `replayOnto` is the pure state-level replay: every delta operation falls into one case of the EMD table (A2 applied,
 *   A3 already on target, A4 merged by the semantic engine, A5 intent re-executed; C1 same element changed differently,
 *   C2 removed on one side and changed on the other, C3 intent target exists, C4 a rule the replayed result breaks
 *   although both sides passed alone, C5 the replayed change is breaking for an endpoint of the baseline). Derived
 *   values never conflict (A1): they are not part of the delta and are recomputed by stamping.
 * - `rebase`, `rebaseStatus`, `rebaseResolve`, `rebaseContinue`, `rebaseAbort` are the git commands: the replay runs in
 *   a temporary worktree at the target tip (the user's checkout is untouched until success), the result is stamped
 *   (track W's `stampInMemory`, EMD §13.2 steps 5–6) and written as one commit on the target tip with the trailers of
 *   §13.2 plus `Aspec-Rebased-From` (or, with `strategy: 'merge'`, a merge commit with the same tree), and the branch is
 *   moved to it. With conflicts the session is kept under `<git-dir>/aspec-rebase/` and conflict blocks are written
 *   into the worktree files; `--continue` reads both commands and edited blocks back.
 */
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalJson, clone, codePointCompare, isPlainObject } from '../util/canon.ts';
import { rootContextForKind } from '../oas/context.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { parseYaml, toValue } from '../yaml/parse.ts';
import { mergeValues } from '../merge/engine.ts';
import { boundary } from '../util/crashpoint.ts';
import { git, gitDir } from '../vcs/git.ts';
import { cloneState, kindOfPath, repoPathOf, type TreeState } from './state.ts';
import {
  apiContent, applyOp, computeDelta, deltaText, executeIntent, idCtx, idGet, idSet, isIntent, stateAt, ticketOf, type Delta, type DeltaOp, type Resolution,
} from './delta.ts';
import {
  checkResolution, commandsFor, conflictIdOf, fileWithBlocks, problemKey, readBack, renderStatus, validateState, type RebaseConflict, type ResolutionOption,
} from './conflicts.ts';
import {
  breakingEndpoints, operationsOf, refClosure, renderBundleOf, resolvedOf, treeOf, versionAuto, versionEndpoint,
} from '../entity/version.ts';
import { buildModel } from '../compare/model.ts';
import { classifyChanges, worstClass } from '../compare/classify.ts';
import type { ChangeClass } from '../compare/types.ts';
import { stampInMemory } from '../workflow/prepare.ts';
import type { ChangeConfig } from '../workflow/config.ts';

type Obj = Record<string, unknown>;

export type ReplayCase = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'blocked' | 'resolved';

export interface ReplayEntry { op?: string; element: string; case: ReplayCase; conflict?: string; detail?: string }

export interface ReplayInput {
  base: TreeState;
  head: TreeState;
  target: TreeState;
  delta: Delta;
  resolutions?: Map<string, Resolution>;
  /** baseline of the C5 check (default: the target; a release state for `change.baseline: release`) */
  baseline?: TreeState;
  /** skip the C5 check */
  noBreakingCheck?: boolean;
  /** skip the C4 validation (re-derive mode validates after the version split) */
  noValidation?: boolean;
}

export interface ReplayResult {
  /** API content of the replayed result (derived values stripped) */
  state: TreeState;
  entries: ReplayEntry[];
  conflicts: RebaseConflict[];
  counts: Record<string, number>;
}

const eqv = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null) && (a === undefined) === (b === undefined);

/** Replay a delta onto a target state (EMD §13.6 step 3). Pure: no git, no files. */
export async function replayOnto(i: ReplayInput): Promise<ReplayResult> {
  const B0 = apiContent(i.base), H0 = apiContent(i.head), T0 = apiContent(i.target);
  const S = cloneState(T0);
  const res = i.resolutions ?? new Map<string, Resolution>();
  const entries: ReplayEntry[] = [];
  const conflicts: RebaseConflict[] = [];
  const blocked = new Set<string>();
  const changedAtTarget = (file: string) => canonicalJson(B0.files.get(file)?.value ?? null) !== canonicalJson(T0.files.get(file)?.value ?? null);
  /** Record a conflict; with a resolution for it, the conflict is recorded as resolved and the decision returned. */
  const conflict = (c: Omit<RebaseConflict, 'commands' | 'state' | 'endpoints'>): Resolution | undefined => {
    const r = res.get(c.id);
    const full: RebaseConflict = { ...c, endpoints: [], commands: commandsFor(c), state: r ? 'resolved' : 'open', ...(r ? { resolution: r } : {}) };
    conflicts.push(full);
    entries.push({ ...(c.op ? { op: c.op } : {}), element: c.element, case: r ? 'resolved' : c.case, conflict: c.id, ...(r ? { detail: `${c.case} resolved: ${r.decision}` } : {}) });
    return r;
  };

  for (const op of i.delta.operations) {
    if (op.dependsOn?.some((d) => blocked.has(d))) { blocked.add(op.id); entries.push({ op: op.id, element: op.element, case: 'blocked', detail: `depends on ${op.dependsOn.join(', ')}` }); continue; }
    if (isIntent(op)) {
      const id = conflictIdOf(['intent', op.op, op.kind, op.from, op.to ?? String(op.version ?? '')]);
      const out = await executeIntent(S, op);
      if (out.ok) { entries.push({ op: op.id, element: op.element, case: 'A5', detail: `re-executed (${out.files.length} files)` }); continue; }
      const c3 = out.reason === 'target-exists';
      const r = conflict({
        id, case: c3 ? 'C3' : 'C2', element: op.element, op: op.id,
        values: { branch: { op: op.op, from: op.from, to: op.to ?? op.version } },
        detail: c3 ? `the target already has ${op.to ?? `v${op.version}`}` : `the source of the ${op.op} (${op.from}) does not exist on the target`,
        options: c3 ? (op.op === 'version' ? ['existing', 'target', 'branch'] : ['existing', 'target']) : ['target'],
      });
      if (r?.decision === 'existing') continue; // the edits that depend on the intent apply to the existing element
      if (r?.decision === 'branch' && op.op === 'version') {
        const ex = operationsOf(S).get(op.to!);
        if (ex) S.files.delete(ex.file);
        if ((await executeIntent(S, op)).ok) continue;
      }
      blocked.add(op.id);
      continue;
    }
    // element-level operation
    const id = conflictIdOf([op.file, op.path, op.op]);
    const file = op.file!;
    const path = op.path ?? '';
    const f = S.files.get(file);
    const rootCtx = rootContextForKind(f?.kind ?? kindOfPath(S, file));
    const cur = path === '' ? f?.value : f ? idGet(f.value, rootCtx, path) : undefined;
    const set = (v: unknown): boolean => {
      if (path === '') { if (v === undefined) S.files.delete(file); else S.files.set(file, { kind: f?.kind ?? kindOfPath(S, file), value: clone(v) }); return true; }
      if (!f) return false;
      const x = idSet(f.value, rootCtx, path, v === undefined ? undefined : clone(v));
      if (x.ok) f.value = x.value;
      return x.ok;
    };
    const decided = (r: Resolution | undefined) => {
      if (r?.decision === 'branch') set(op.op === 'remove' ? undefined : op.after);
      else if (r?.decision === 'value') set(r.value);
    };
    if (op.op === 'reorder') {
      const fail = applyOp(S, op, false);
      entries.push({ op: op.id, element: op.element, case: fail ? 'A3' : changedAtTarget(file) ? 'A4' : 'A2', detail: fail ? 'order target not found' : 'order' });
      continue;
    }
    const after = op.op === 'remove' ? undefined : op.after;
    const before = op.op === 'add' ? undefined : op.before;
    if (eqv(cur, after)) { entries.push({ op: op.id, element: op.element, case: 'A3', detail: 'already on target' }); continue; }
    if (eqv(cur, before) && (path === '' || f)) {
      const fail = applyOp(S, { ...op }, false);
      if (!fail) { entries.push({ op: op.id, element: op.element, case: changedAtTarget(file) ? 'A4' : 'A2' }); continue; }
    }
    const base = op.before;
    const removedAtTarget = (path !== '' && !f) || (cur === undefined && op.op !== 'add');
    const removedOnBranch = op.op === 'remove';
    if (removedAtTarget || removedOnBranch) {
      decided(conflict({ id, case: 'C2', element: op.element, op: op.id, file, path, values: { base, target: cur, branch: after }, detail: removedAtTarget ? 'removed on the target, changed on the branch' : 'changed on the target, removed on the branch', options: ['target', 'branch', 'value'] }));
      continue;
    }
    const nodeCtx = path === '' ? rootCtx : idCtx(f!.value, rootCtx, path, after);
    // both sides added a map at the same place: merge them as additions to an empty map (disjoint keys merge)
    const addBase = op.op === 'add' ? (isPlainObject(cur) && isPlainObject(after) ? {} : undefined) : base;
    const m = mergeValues(addBase, cur, after, nodeCtx);
    if (!m.conflicts.length && m.value !== undefined) {
      set(m.value);
      entries.push({ op: op.id, element: op.element, case: 'A4', detail: 'merged with the target\'s change' });
      continue;
    }
    decided(conflict({ id, case: 'C1', element: op.element, op: op.id, file, path, values: { base, target: cur, branch: after }, detail: 'changed on both sides to different values', options: ['target', 'branch', 'value'] }));
  }

  // C4: rules the replayed result breaks that neither side broke alone
  const known = i.noValidation ? new Set<string>() : new Set([...(await validateState(T0)), ...(await validateState(H0))].map(problemKey));
  const seen = new Set<string>();
  for (let round = 0; round < (i.noValidation ? 0 : 3); round++) {
    const problems = (await validateState(S)).filter((p) => !known.has(problemKey(p)));
    let changed = false;
    for (const p of problems) {
      const id = conflictIdOf(['C4', p.rule, p.file, p.detail]);
      if (seen.has(id)) continue;
      seen.add(id);
      const f = S.files.get(p.file);
      const ctx = f ? rootContextForKind(f.kind) : 'Opaque';
      const at = (st: TreeState) => { const x = st.files.get(p.file); return x ? (p.path === '' ? x.value : idGet(x.value, ctx, p.path)) : undefined; };
      const tv = at(T0);
      const r = conflict({ id, case: 'C4', element: elementLabel(S, p.file), file: p.file, path: p.path, rule: p.rule, values: { base: at(B0), target: tv, branch: at(H0) }, detail: p.detail, options: ['target', 'value'] });
      if (r && f && (r.decision === 'target' || r.decision === 'value')) {
        const v = r.decision === 'target' ? tv : r.value;
        if (p.path === '') { if (v === undefined) S.files.delete(p.file); else f.value = clone(v); changed = true; }
        else { const x = idSet(f.value, ctx, p.path, v === undefined ? undefined : clone(v)); if (x.ok) { f.value = x.value; changed = true; } }
      }
    }
    if (!changed) break;
  }

  // C5: the replayed change is breaking for an endpoint of the baseline
  if (!i.noBreakingCheck) {
    const baseline = apiContent(i.baseline ?? i.target);
    const [rt, rs] = await Promise.all([resolvedOf(T0), resolvedOf(S)]);
    const touched = new Set([...rs].filter(([k, e]) => rt.get(k)?.digest !== e.digest).map(([k]) => k));
    const breaking = (await breakingEndpoints(baseline, S)).filter((b) => !b.removed && touched.has(b.key));
    for (const b of breaking) {
      const id = conflictIdOf(['C5', b.key]);
      const r = conflict({ id, case: 'C5', element: `endpoint ${b.key}`, values: { branch: b.changes.map((c) => c.identityPath) }, detail: `the replayed change is breaking for ${b.key}, which exists in the baseline`, options: ['version'] });
      if (r?.decision === 'version') {
        const v = await versionEndpoint(S, b.key, { baseline: T0 });
        if (v.ok) S.files = v.state.files;
        else { const c = conflicts.at(-1)!; c.state = 'open'; delete c.resolution; c.detail += ` (version failed: ${v.findings.map((x) => x.code).join(', ')})`; }
      }
    }
  }

  // classification of each side for the endpoints a conflict reaches; the tickets behind both sides
  if (conflicts.length) await classifyConflicts(conflicts, B0, T0, H0);
  for (const c of conflicts) {
    const raw = c.file ? i.target.files.get(c.file)?.value : undefined;
    const rb = isPlainObject(raw) && isPlainObject(raw['x-aspec-rev']) ? raw['x-aspec-rev'] as Obj : undefined;
    const ch = rb && isPlainObject(rb.changes) ? rb.changes as Record<string, string> : undefined;
    const target = ch && typeof rb!.revision === 'number' ? ch[String(rb!.revision)] : undefined;
    c.tickets = { ...(target ? { target } : {}), ...(i.delta.ticket ? { branch: i.delta.ticket } : {}) };
  }
  const counts: Record<string, number> = {};
  for (const e of entries) counts[e.case] = (counts[e.case] ?? 0) + 1;
  // A1: derived values that differ between the branch and the target (recomputed, never a conflict)
  counts.A1 = derivedClashes(i.target, i.head).length;
  return { state: S, entries, conflicts: conflicts.sort((a, b) => codePointCompare(a.id, b.id)), counts };
}

function elementLabel(s: TreeState, file: string): string {
  const k = s.files.get(file)?.kind ?? kindOfPath(s, file);
  return `${k} ${file}`;
}

/** Elements whose `x-aspec-rev` block (or the root index) differs between the target and the branch (case A1). */
export function derivedClashes(target: TreeState, head: TreeState): string[] {
  const out: string[] = [];
  for (const [file, f] of target.files) {
    const h = head.files.get(file);
    if (!h || !isPlainObject(f.value) || !isPlainObject(h.value)) continue;
    if (canonicalJson(f.value['x-aspec-rev'] ?? null) !== canonicalJson(h.value['x-aspec-rev'] ?? null)) out.push(file);
  }
  return out.sort(codePointCompare);
}

async function classifyConflicts(conflicts: RebaseConflict[], B0: TreeState, T0: TreeState, H0: TreeState): Promise<void> {
  const norm = (k: string) => k.replace(/\{[^}]*\}/g, '{}');
  const classes = async (a: TreeState, b: TreeState) => {
    const [da, db] = await Promise.all([renderBundleOf(a), renderBundleOf(b)]);
    const m = new Map<string, ChangeClass[]>();
    for (const c of classifyChanges(buildModel(clone(da) as Obj), buildModel(clone(db) as Obj))) if (c.operation) (m.get(c.operation) ?? m.set(c.operation, []).get(c.operation)!).push(c.class);
    return m;
  };
  let ct: Map<string, ChangeClass[]>, cb: Map<string, ChangeClass[]>;
  try { [ct, cb] = await Promise.all([classes(B0, T0), classes(B0, H0)]); } catch { return; }
  const ops = [...operationsOf(T0).values()];
  const closures = new Map<string, Set<string>>();
  const closure = (f: string) => closures.get(f) ?? closures.set(f, refClosure(T0, f)).get(f)!;
  for (const c of conflicts) {
    const keys = c.file ? ops.filter((o) => o.file === c.file || closure(o.file).has(c.file!)).map((o) => o.key)
      : c.element.startsWith('endpoint ') ? [c.element.slice('endpoint '.length)] : [];
    // endpoints the element reaches whose resolved body either side changes
    c.endpoints = keys.sort(codePointCompare).map((k) => {
      const t = worstClass(ct.get(norm(k)) ?? []), b = worstClass(cb.get(norm(k)) ?? []);
      return { key: k, ...(t ? { target: t } : {}), ...(b ? { branch: b } : {}) };
    }).filter((e) => e.target || e.branch || c.case === 'C5');
  }
}

// ---------------------------------------------------------------------------------------------------------------
// final texts: replayed API content + target stamps, re-stamped against the target (prepare, EMD §13.2 steps 5–6)

export interface FinalTexts { files: Map<string, string | null>; stamped: { element: string; revision: number }[] }

/**
 * Texts of the tree files after a replay, keyed by repository path (`null` = delete). Files whose API content equals
 * the target's keep the target's bytes; changed files carry the target's `x-aspec-rev` block and are then re-stamped.
 */
export async function finalTexts(targetRaw: TreeState, targetTexts: Map<string, string>, result: TreeState, ticket: string, config?: Partial<ChangeConfig>, opts: { stamp?: boolean } = {}): Promise<FinalTexts> {
  const T0 = apiContent(targetRaw);
  const merged = cloneState(result);
  for (const [file, f] of merged.files) {
    const t = targetRaw.files.get(file);
    if (t && isPlainObject(t.value) && t.value['x-aspec-rev'] !== undefined && isPlainObject(f.value)) f.value = { 'x-aspec-rev': clone(t.value['x-aspec-rev']), ...f.value };
    if (file === 'openapi.yaml' && t && isPlainObject(t.value) && isPlainObject(f.value)) for (const k of ['paths', 'webhooks']) if (t.value[k] !== undefined) (f.value as Obj)[k] = clone(t.value[k]);
  }
  const { refreshRootIndex } = await import('../entity/version.ts');
  refreshRootIndex(merged);
  const out = new Map<string, string | null>();
  const texts = new Map<string, string>();
  for (const [file, f] of merged.files) {
    const rp = repoPathOf(merged, file);
    const unchanged = T0.files.has(file) && canonicalJson(T0.files.get(file)!.value) === canonicalJson(result.files.get(file)!.value) && targetTexts.has(rp);
    texts.set(rp, unchanged ? targetTexts.get(rp)! : serializeValue(f.value, rootContextForKind(f.kind), {}));
  }
  if (opts.stamp === false) {
    for (const [rp, text] of texts) out.set(rp, text);
    for (const file of targetRaw.files.keys()) { const rp = repoPathOf(targetRaw, file); if (!out.has(rp)) out.set(rp, null); }
    return { files: out, stamped: [] };
  }
  const [tt, mt] = await Promise.all([treeOf(targetRaw), treeOfTexts(merged, texts)]);
  const st = await stampInMemory({ target: tt, head: mt, ticket, ...(config ? { config } : {}) });
  for (const [rp, text] of texts) out.set(rp, st.files.get(rp) ?? text);
  for (const file of targetRaw.files.keys()) { const rp = repoPathOf(targetRaw, file); if (!out.has(rp)) out.set(rp, null); }
  return { files: out, stamped: st.stamped.map((s) => ({ element: s.element, revision: s.revision })) };
}

async function treeOfTexts(s: TreeState, texts: Map<string, string>) {
  const { MemoryStore } = await import('../store/store.ts');
  const { loadTree } = await import('../layout/tree.ts');
  const { manifestTextOf } = await import('../entity/version.ts');
  return loadTree(new MemoryStore({ 'aspec.yaml': manifestTextOf(s), ...Object.fromEntries(texts) }));
}

// ---------------------------------------------------------------------------------------------------------------
// git session

export interface RebaseOptions {
  /** target ref (default `main`) */
  onto?: string;
  ticket?: string;
  /** `rebase` (default): one commit on the target tip; `merge`: a merge commit of the target into the branch */
  strategy?: 'rebase' | 'merge';
  /** ref of the C5 baseline (default: the target) */
  baseline?: string;
  /** stamping configuration (track W) */
  config?: Partial<ChangeConfig>;
  /** who runs the command (recorded with resolutions) */
  by?: string;
}

export interface RebaseSession {
  version: 1;
  branch: string;
  oldHead: string;
  base: string;
  onto: string;
  ontoRef: string;
  baseline?: string;
  ticket: string;
  strategy: 'rebase' | 'merge';
  worktree: string;
  config?: Partial<ChangeConfig>;
  delta: Delta;
  resolutions: Record<string, Resolution>;
  conflicts: RebaseConflict[];
  labels: Record<string, string[]>;
  /** re-derive mode: the commit before `version --auto` (its parent holds the intended change) */
  intended?: string;
  /** written after the final commit exists (crash recovery) */
  finalCommit?: string;
  applied: number;
}

export interface RebaseResult {
  status: 'done' | 'conflicts' | 'refused';
  branch: string;
  commit?: string;
  oldHead?: string;
  onto?: string;
  pushCommand?: string;
  conflicts: RebaseConflict[];
  entries: ReplayEntry[];
  counts: Record<string, number>;
  delta?: Delta;
  trailers?: Record<string, string>;
  reason?: string;
  ms?: Record<string, number>;
}

const SESSION = 'aspec-rebase';

async function sessionDir(repo: string): Promise<string> { return join(await gitDir(repo), SESSION); }

async function readSession(repo: string): Promise<RebaseSession | undefined> {
  const f = join(await sessionDir(repo), 'session.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as RebaseSession : undefined;
}

async function writeSession(repo: string, s: RebaseSession): Promise<void> {
  const d = await sessionDir(repo);
  mkdirSync(d, { recursive: true });
  const tmp = join(d, 'session.json.tmp');
  writeFileSync(tmp, JSON.stringify(s, null, 2));
  renameSync(tmp, join(d, 'session.json'));
}

async function rev(repo: string, r: string): Promise<string> { return (await git(repo, ['rev-parse', '--verify', `${r}^{commit}`])).stdout.trim(); }

async function textsAt(repo: string, sha: string, root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ls = await git(repo, ['ls-tree', '-r', '-z', '--full-tree', sha]);
  const { CatFileBatch } = await import('../vcs/git.ts');
  const batch = new CatFileBatch(repo);
  try {
    for (const rec of ls.stdout.split('\0')) {
      if (!rec) continue;
      const tab = rec.indexOf('\t');
      const p = rec.slice(tab + 1);
      if (root && !p.startsWith(`${root}/`)) continue;
      const oid = rec.slice(0, tab).split(' ')[2]!;
      out.set(p, Buffer.from((await batch.read(oid))!).toString('utf8'));
    }
  } finally { batch.close(); }
  return out;
}

/** `aspec rebase [--onto <ref>]`: replay the branch's delta on the target tip. */
export async function rebase(repo: string, o: RebaseOptions = {}): Promise<RebaseResult> {
  const t0 = performance.now();
  if (await readSession(repo)) return { status: 'refused', branch: '', conflicts: [], entries: [], counts: {}, reason: 'a rebase is in progress: run `aspec rebase --continue` or `aspec rebase --abort`' };
  const branch = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  const ticket = ticketOf(branch, o.ticket ? { ticket: o.ticket } : {});
  if (!ticket) return { status: 'refused', branch, conflicts: [], entries: [], counts: {}, reason: 'CC-001: the branch has no ticket' };
  const oldHead = await rev(repo, 'HEAD');
  const ontoRef = o.onto ?? 'main';
  const onto = await rev(repo, ontoRef);
  const base = (await git(repo, ['merge-base', oldHead, onto])).stdout.trim();
  // a branch whose breaking change was versioned by `aspec version --auto` (commit trailer `Aspec-Version: auto`) and not
  // edited afterwards replays the intended change and re-derives the split on the target (re-derive mode)
  const intended = await intendedOf(repo, base, oldHead);
  const [bs, hs] = await Promise.all([stateAt(repo, base), stateAt(repo, intended ?? oldHead)]);
  const delta = await computeDelta(bs, hs, { ticket, base, head: intended ?? oldHead });
  if (!delta.exact) return { status: 'refused', branch, conflicts: [], entries: [], counts: {}, delta, reason: 'CC-013: the delta is not exact' };
  const worktree = mkdtempSync(join(tmpdir(), 'aspec-rebase-'));
  rmSync(worktree, { recursive: true, force: true });
  await git(repo, ['worktree', 'add', '--detach', worktree, onto]);
  const baseline = o.baseline ? await rev(repo, o.baseline) : undefined;
  const session: RebaseSession = { version: 1, branch, oldHead, base, onto, ontoRef, ...(baseline ? { baseline } : {}), ...(intended ? { intended } : {}), ticket, strategy: o.strategy ?? 'rebase', worktree, ...(o.config ? { config: o.config } : {}), delta, resolutions: {}, conflicts: [], labels: {}, applied: 0 };
  await writeSession(repo, session);
  const r = await step(repo, session, o.by);
  r.ms = { ...(r.ms ?? {}), total: performance.now() - t0 };
  return r;
}

/** Replay with the session's resolutions; on success stamp, commit and move the branch. */
async function step(repo: string, session: RebaseSession, by?: string): Promise<RebaseResult> {
  const ms: Record<string, number> = {};
  let t = performance.now();
  const [bs, hs, ts] = await Promise.all([stateAt(repo, session.base), stateAt(repo, session.intended ?? session.oldHead), stateAt(repo, session.onto)]);
  const baseline = session.baseline ? await stateAt(repo, session.baseline) : undefined;
  const resolutions = new Map(Object.entries(session.resolutions));
  const rr = await replayOnto({ base: bs, head: hs, target: ts, delta: session.delta, resolutions, ...(baseline ? { baseline } : {}), ...(session.intended ? { noBreakingCheck: true, noValidation: true } : {}) });
  let intendedState: TreeState | undefined;
  if (session.intended && !rr.conflicts.some((c) => c.state === 'open')) {
    intendedState = cloneState(rr.state);
    // re-derive the split: version every endpoint the replayed change breaks on the target (EMD §13.4)
    const v = await versionAuto(apiContent(ts), rr.state, { forkEntity: true });
    if (v.ok) {
      rr.state.files = v.state.files;
      rr.entries.push({ element: 'version --auto', case: 'A5', detail: `re-derived: ${v.endpoints.map((e) => e.to).join(', ') || 'nothing to version'}` });
      rr.counts.A5 = (rr.counts.A5 ?? 0) + 1;
      // C4 after the split: rules the result breaks that neither the target nor the branch broke
      const [hv] = await Promise.all([stateAt(repo, session.oldHead)]);
      const known = new Set([...(await validateState(apiContent(ts))), ...(await validateState(apiContent(hv)))].map(problemKey));
      for (const p of (await validateState(rr.state)).filter((x) => !known.has(problemKey(x)))) {
        const id = conflictIdOf(['C4', p.rule, p.file, p.detail]);
        const r = resolutions.get(id);
        const f = rr.state.files.get(p.file);
        const ctx = f ? rootContextForKind(f.kind) : 'Opaque';
        const at = (st: TreeState) => { const x = apiContent(st).files.get(p.file); return x ? (p.path === '' ? x.value : idGet(x.value, ctx, p.path)) : undefined; };
        if (r && f && (r.decision === 'target' || r.decision === 'value')) {
          const nv = r.decision === 'target' ? at(ts) : r.value;
          const x = p.path === '' ? { ok: true as const, value: nv } : idSet(f.value, ctx, p.path, nv === undefined ? undefined : clone(nv));
          if (x.ok) f.value = x.value;
        }
        rr.conflicts.push({ id, case: 'C4', element: elementLabel(rr.state, p.file), file: p.file, path: p.path, rule: p.rule, values: { target: at(ts), branch: at(hv) }, detail: p.detail, options: ['target', 'value'], endpoints: [], commands: commandsFor({ id, options: ['target', 'value'] }), state: r ? 'resolved' : 'open', ...(r ? { resolution: r } : {}) });
        rr.counts.C4 = (rr.counts.C4 ?? 0) + 1;
      }
    }
    else {
      const id = conflictIdOf(['C5', 'version --auto']);
      rr.conflicts.push({ id, case: 'C5', element: 'version --auto', values: { branch: v.findings.map((f) => f.detail) }, detail: `re-deriving the version split on the target failed: ${v.findings.map((f) => f.code).join(', ')}`, options: ['value'], endpoints: [], commands: commandsFor({ id, options: ['value'] }), state: 'open' });
    }
  }
  ms.replay = performance.now() - t;
  for (const c of rr.conflicts) if (session.labels[c.id]) c.labels = session.labels[c.id];
  session.conflicts = rr.conflicts;
  session.applied = rr.entries.filter((e) => ['A2', 'A3', 'A4', 'A5', 'resolved'].includes(e.case)).length;
  const open = rr.conflicts.filter((c) => c.state === 'open');
  const targetTexts = await textsAt(repo, session.onto, ts.root);
  boundary('rebase:replayed');
  // the worktree starts from the target tip on every step (edited conflict blocks were read back before)
  await git(session.worktree, ['reset', '-q', '--hard', session.onto]);
  for (const u of (await git(session.worktree, ['ls-files', '--others', '-z'])).stdout.split('\0').filter(Boolean)) rmSync(join(session.worktree, u), { force: true });
  if (open.length) {
    // working state: the replayed files with conflict blocks, in the worktree
    writeWorktree(session.worktree, ts, targetTexts, rr.state, open);
    await writeSession(repo, session);
    return { status: 'conflicts', branch: session.branch, oldHead: session.oldHead, onto: session.onto, conflicts: rr.conflicts, entries: rr.entries, counts: rr.counts, delta: session.delta, ms };
  }
  t = performance.now();
  const ft = await finalTexts(ts, targetTexts, rr.state, session.ticket, session.config);
  ms.stamp = performance.now() - t;
  t = performance.now();
  const writeTexts = (files: Map<string, string | null>) => {
    for (const [rp, text] of files) {
      const p = join(session.worktree, rp);
      if (text === null) rmSync(p, { force: true });
      else { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); }
    }
  };
  // re-derive mode keeps the intended change and the version split as two commits, so a later rebase re-derives again
  if (intendedState && session.strategy !== 'merge') {
    writeTexts((await finalTexts(ts, targetTexts, intendedState, session.ticket, session.config, { stamp: false })).files);
    await git(session.worktree, ['add', '-A']);
    await git(session.worktree, ['commit', '-q', '--allow-empty', '-F', '-'], { input: `${session.ticket}: intended change (rebased)

Aspec-Ticket: ${session.ticket}
` });
  }
  writeTexts(new Map([...ft.files].filter(([rp, text]) => text === null || targetTexts.get(rp) !== text || intendedState)));
  boundary('rebase:written');
  // the delta with its resolutions (EMD §13.6: every resolution is recorded in the delta and in a trailer)
  const byOp = new Map(rr.conflicts.filter((c) => c.resolution && c.op).map((c) => [c.op!, { ...c.resolution!, conflict: c.id }]));
  const delta: Delta = { ...session.delta, operations: session.delta.operations.map((op) => byOp.has(op.id) ? { ...op, resolution: byOp.get(op.id)! } : op) };
  const trailers: Record<string, string> = { 'Aspec-Ticket': session.ticket, 'Aspec-Target': session.onto, 'Aspec-Delta': `sha256:${delta.digest}`, 'Aspec-Rebased-From': session.oldHead, ...(session.intended ? { 'Aspec-Version': 'auto' } : {}) };
  const resLines = rr.conflicts.filter((c) => c.resolution).map((c) => `Aspec-Resolution: ${c.id}=${c.resolution!.decision}${c.resolution!.by ? ` by ${c.resolution!.by}` : ''}`);
  const msg = `${session.ticket}: ${summaryOf(delta)}\n\n${Object.entries(trailers).map(([k, v]) => `${k}: ${v}`).join('\n')}${resLines.length ? `\n${resLines.join('\n')}` : ''}\n`;
  await git(session.worktree, ['add', '-A']);
  await git(session.worktree, ['commit', '-q', '--allow-empty', '-F', '-'], { input: msg });
  let commit = (await git(session.worktree, ['rev-parse', 'HEAD'])).stdout.trim();
  if (session.strategy === 'merge') {
    const tree = (await git(repo, ['rev-parse', `${commit}^{tree}`])).stdout.trim();
    commit = (await git(repo, ['commit-tree', tree, '-p', session.oldHead, '-p', session.onto, '-F', '-'], { input: msg })).stdout.trim();
  }
  session.finalCommit = commit;
  await writeSession(repo, session);
  ms.commit = performance.now() - t;
  boundary('rebase:committed');
  await moveBranch(repo, session);
  boundary('rebase:ref-updated');
  writeFileSync(join(await gitDir(repo), `aspec-delta-${session.ticket}.json`), deltaText(delta));
  await cleanup(repo, session);
  void by;
  return {
    status: 'done', branch: session.branch, commit, oldHead: session.oldHead, onto: session.onto,
    pushCommand: session.strategy === 'merge' ? `git push origin ${session.branch}` : `git push --force-with-lease=${session.branch}:${session.oldHead} origin ${session.branch}`,
    conflicts: rr.conflicts, entries: rr.entries, counts: rr.counts, delta, trailers, ms,
  };
}

/**
 * The intended head of a branch whose last API change was `aspec version --auto`: the parent of the first commit in
 * `base..head` (first parent) with the trailer `Aspec-Version: auto`, when nothing but derived values changed after it.
 */
export async function intendedOf(repo: string, base: string, head: string): Promise<string | undefined> {
  const log = (await git(repo, ['log', '--first-parent', '--reverse', '--format=%H%x00%B%x01', `${base}..${head}`])).stdout;
  const commits = log.split('\x01').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf('\0'); return { sha: x.slice(0, i), body: x.slice(i + 1) }; });
  const v = commits.find((c) => /^Aspec-Version: auto$/m.test(c.body));
  if (!v) return undefined;
  const [vs, hs] = await Promise.all([stateAt(repo, v.sha), stateAt(repo, head)]);
  const post = await computeDelta(vs, hs);
  if (post.operations.length) return undefined;
  return (await git(repo, ['rev-parse', `${v.sha}^`])).stdout.trim();
}

function summaryOf(d: Delta): string {
  const els = [...new Set(d.operations.map((o) => o.element))];
  return `${d.operations.length} change(s) to ${els.length} element(s), rebased`;
}

/** Write the replayed state into the worktree, with conflict blocks for the open element conflicts. */
function writeWorktree(wt: string, target: TreeState, targetTexts: Map<string, string>, s: TreeState, open: RebaseConflict[]): void {
  const byFile = new Map<string, RebaseConflict[]>();
  for (const c of open) if (c.file && c.path) (byFile.get(c.file) ?? byFile.set(c.file, []).get(c.file)!).push(c);
  for (const [file, f] of s.files) {
    const rp = repoPathOf(s, file);
    const text = byFile.has(file) ? fileWithBlocks(s, file, byFile.get(file)!)! : serializeValue(f.value, rootContextForKind(f.kind), {});
    const t = target.files.get(file);
    if (!byFile.has(file) && t && canonicalJson(apiContent({ ...target, files: new Map([[file, t]]) }).files.get(file)!.value) === canonicalJson(f.value)) continue;
    mkdirSync(dirname(join(wt, rp)), { recursive: true });
    writeFileSync(join(wt, rp), text);
  }
  for (const file of target.files.keys()) if (!s.files.has(file)) rmSync(join(wt, repoPathOf(target, file)), { force: true });
  void targetTexts;
}

async function moveBranch(repo: string, s: RebaseSession): Promise<void> {
  const cur = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  const at = (await git(repo, ['rev-parse', `refs/heads/${s.branch}`])).stdout.trim();
  if (at === s.finalCommit) return;
  if (cur === s.branch) await git(repo, ['reset', '-q', '--keep', s.finalCommit!]);
  else await git(repo, ['update-ref', `refs/heads/${s.branch}`, s.finalCommit!, s.oldHead]);
}

async function cleanup(repo: string, s: RebaseSession): Promise<void> {
  await git(repo, ['worktree', 'remove', '--force', s.worktree], { allowFail: true });
  rmSync(s.worktree, { recursive: true, force: true });
  await git(repo, ['worktree', 'prune'], { allowFail: true });
  rmSync(await sessionDir(repo), { recursive: true, force: true });
}

/** `aspec rebase status` (EMD §13.6): open conflicts with element, values, affected endpoints and next commands. */
export async function rebaseStatus(repo: string, format: 'text' | 'json' | 'md' = 'text'): Promise<string> {
  const s = await readSession(repo);
  if (!s) return format === 'json' ? '{"inProgress":false}\n' : 'no rebase in progress\n';
  return renderStatus({ branch: s.branch, onto: s.onto, ticket: s.ticket, open: s.conflicts.filter((c) => c.state === 'open'), resolved: s.conflicts.filter((c) => c.state === 'resolved'), applied: s.applied }, format);
}

export type ResolveDecision =
  | { take: 'target' | 'branch' | 'existing' }
  | { valueFile: string }
  | { value: unknown }
  | { version: true };

export interface ResolveResult { ok: boolean; reason?: string; problems?: { rule: string; file: string; detail: string }[] }

/** `aspec rebase resolve <id> --take target|branch | --value-file f | --version`. A resolution that breaks a rule is refused. */
export async function rebaseResolve(repo: string, id: string, d: ResolveDecision, by?: string): Promise<ResolveResult> {
  const s = await readSession(repo);
  if (!s) return { ok: false, reason: 'no rebase in progress' };
  const c = s.conflicts.find((x) => x.id === id);
  if (!c) return { ok: false, reason: `unknown conflict ${id}` };
  let r: Resolution;
  if ('take' in d) r = { conflict: id, decision: d.take };
  else if ('version' in d) r = { conflict: id, decision: 'version' };
  else r = { conflict: id, decision: 'value', value: 'valueFile' in d ? toValue(parseYaml(readFileSync(d.valueFile, 'utf8'))) : d.value };
  const opt: ResolutionOption = r.decision;
  if (!c.options.includes(opt)) return { ok: false, reason: `conflict ${id} (${c.case}) cannot be resolved with ${opt}; options: ${c.options.join(', ')}` };
  if (r.decision === 'value' || r.decision === 'branch') {
    const value = r.decision === 'value' ? r.value : c.values.branch;
    const ts = await stateAt(repo, s.onto);
    const probe = await replayOnto({ base: await stateAt(repo, s.base), head: await stateAt(repo, s.oldHead), target: ts, delta: s.delta, resolutions: new Map(Object.entries(s.resolutions)), noBreakingCheck: true });
    const problems = await checkResolution(probe.state, c, value);
    if (problems.length) return { ok: false, reason: 'the resolution breaks a rule', problems: problems.map((p) => ({ rule: p.rule, file: p.file, detail: p.detail })) };
  }
  if (by) r.by = by;
  s.resolutions[id] = r;
  c.state = 'resolved';
  c.resolution = r;
  await writeSession(repo, s);
  return { ok: true };
}

/** Mark a conflict for a person (`needs-decision`, HLD §6.5). */
export async function rebaseLabel(repo: string, id: string, label: string): Promise<boolean> {
  const s = await readSession(repo);
  const c = s?.conflicts.find((x) => x.id === id);
  if (!s || !c) return false;
  s.labels[id] = [...new Set([...(s.labels[id] ?? []), label])];
  c.labels = s.labels[id];
  await writeSession(repo, s);
  return true;
}

/** `aspec rebase --continue`: read conflict blocks edited in the worktree, replay with every resolution, finish when clean. */
export async function rebaseContinue(repo: string, o: { by?: string } = {}): Promise<RebaseResult> {
  const s = await readSession(repo);
  if (!s) return { status: 'refused', branch: '', conflicts: [], entries: [], counts: {}, reason: 'no rebase in progress' };
  if (s.finalCommit) {
    // crashed after the final commit: finish the ref update and the cleanup
    await moveBranch(repo, s);
    await cleanup(repo, s);
    return { status: 'done', branch: s.branch, commit: s.finalCommit, oldHead: s.oldHead, onto: s.onto, conflicts: s.conflicts, entries: [], counts: {} };
  }
  const ts = await stateAt(repo, s.onto);
  for (const c of s.conflicts) {
    if (c.state !== 'open' || !c.file || !c.path || s.resolutions[c.id]) continue;
    const p = join(s.worktree, repoPathOf(ts, c.file));
    if (!existsSync(p)) continue;
    const kind = ts.files.get(c.file)?.kind ?? kindOfPath(ts, c.file);
    const rb = readBack(readFileSync(p, 'utf8'), kind, c.path);
    if (rb.resolved) s.resolutions[c.id] = { conflict: c.id, decision: 'value', value: rb.value, by: o.by ?? 'ide' };
  }
  await writeSession(repo, s);
  return step(repo, s, o.by);
}

/** `aspec rebase --abort`: discard the working state; the branch is exactly as before. */
export async function rebaseAbort(repo: string): Promise<boolean> {
  const s = await readSession(repo);
  if (!s) return false;
  const at = (await git(repo, ['rev-parse', `refs/heads/${s.branch}`])).stdout.trim();
  if (at !== s.oldHead) {
    const cur = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
    if (cur === s.branch) await git(repo, ['reset', '-q', '--keep', s.oldHead]);
    else await git(repo, ['update-ref', `refs/heads/${s.branch}`, s.oldHead]);
  }
  await cleanup(repo, s);
  return true;
}

export type { DeltaOp };
