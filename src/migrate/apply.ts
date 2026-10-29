/**
 * Apply on merge, effective state and verify (Migrations design §6, §9.3).
 */
import { posix } from 'node:path';
import { codePointCompare, sha256 } from '../util/canon.ts';
import { cloneState, stateToFiles, type TreeState } from '../change/state.ts';
import { serializeValue } from '../yaml/serialize.ts';
import { rootContextForKind } from '../oas/context.ts';
import { boundary as crashBoundary } from '../util/crashpoint.ts';
import { runCheck } from '../lint/check.ts';
import type { Finding } from '../report/types.ts';
import type { ChangelogEntry, Migration, NormChange } from './types.ts';
import { compile, replayNormalized, type ChangeFailure } from './normalize.ts';
import { derive } from './derive.ts';
import { parseMigration, serializeChangelog, serializeMigration, seqString } from './file.ts';
import { appliedRefs, lastSeq, pendingOrder, readApplied, readChangelog } from './history.ts';
import { treeOfState } from '../change/state.ts';
import { APPLIED_DIR, CHANGELOG_PATH, loadState, manifestText, stateWrites, treeDigest, type Workspace } from './workspace.ts';
import { miFinding } from './rules.ts';
import type { Resolved } from './model.ts';

export interface MaterializeResult {
  ok: boolean;
  state: TreeState;
  changes: NormChange[];
  derived: ReturnType<typeof derive>;
  failures: ChangeFailure[];
  noEffect: string[];
}

/** base + migration → result tree with derived values (the same code for preview, apply and verify). */
export async function materialize(base: TreeState, m: Migration, label: string, opts: { beforeResolved?: Map<string, Resolved>; stamps?: boolean } = {}): Promise<MaterializeResult> {
  const r = await compile(base, m.changes);
  const derived = derive(base, r.state, r.changes, label, { ...(opts.beforeResolved ? { beforeResolved: opts.beforeResolved } : {}), ...(opts.stamps === false ? { stamps: false } : {}) });
  return { ok: r.failures.length === 0, state: r.state, changes: r.changes, derived, failures: r.failures, noEffect: r.noEffect };
}

/** Repository-path texts of the files a migration touched (`null` for removed files). */
export function touchedWrites(s: TreeState, files: Iterable<string>): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const f of [...new Set(files)].sort(codePointCompare)) {
    const x = s.files.get(f);
    out.set(s.root ? `${s.root}/${f}` : f, x ? serializeValue(x.value, rootContextForKind(x.kind), {}) : null);
  }
  return out;
}

export function stampLabel(seq: string, ticket: string): string { return `${seq} ${ticket}`; }

/** Start migrations: the baseline (§9.3) as `000001-baseline.yaml` and the first changelog entry. */
export async function initMigrations(ws: Workspace, opts: { commit?: string; embed?: boolean; title?: string } = {}): Promise<Migration> {
  if (readChangelog(ws).entries.length) throw new Error('migrations already started');
  const s = await loadState(ws);
  const seq = seqString(1);
  const digest = treeDigest(s);
  const m: Migration = { migration: 'baseline', ticket: 'BASELINE', title: opts.title ?? 'Baseline', base: seqString(0), kind: 'baseline', changes: [], baseline: { treeDigest: digest, ...(opts.commit ? { commit: opts.commit } : {}), ...(opts.embed ? { files: stateToFiles(s) } : {}) }, applied: { seq, base: seqString(0), treeDigest: digest } };
  const text = serializeMigration(m);
  const entry: ChangelogEntry = { seq, migration: 'baseline', ticket: 'BASELINE', title: m.title, kind: 'baseline', sha256: sha256(text), treeDigest: digest, elements: [] };
  ws.writeAll(new Map([[`${APPLIED_DIR}/${seq}-baseline.yaml`, text], [CHANGELOG_PATH, serializeChangelog({ format: 1, entries: [entry] })]]), 'migrate baseline');
  return m;
}

export interface ApplyOptions {
  /** pending paths in merge order (default: first-parent order from git, else alphabetical) */
  order?: string[];
  /** only the first N pending migrations */
  limit?: number;
  /** merge commit per pending path (recorded in the changelog) */
  mergeCommits?: Record<string, string>;
  /** run `check --strict` on each result (§6.2 step 5); default true */
  check?: boolean;
  /** called after each migration is written (bot commit per migration) */
  onApplied?: (seq: string, migration: Migration, files: string[]) => void | Promise<void>;
  boundary?: (name: string) => void;
}

export interface AppliedOne { seq: string; migration: string; path: string; ms: number; endpoints: string[]; entities: string[]; stamped: number }
export interface ApplyReport { applied: AppliedOne[]; stopped?: { path: string; findings: Finding[] }; findings: Finding[] }

function elementsOf(changes: NormChange[]): string[] {
  const s = new Set<string>();
  for (const c of changes) for (const p of c.prims) s.add(p.path ? `${p.file}#${p.path}` : p.file);
  return [...s].sort(codePointCompare);
}

/** Blocking findings of the result that the base did not have (fingerprints). */
export async function newBlockingFindings(base: TreeState, result: TreeState, manifest: string): Promise<Finding[]> {
  const [cb, ca] = await Promise.all([runCheck(await treeOfState(base, manifest)), runCheck(await treeOfState(result, manifest))]);
  const known = new Set(cb.findings.map((f) => f.id));
  return ca.findings.filter((f) => (f.level === 'E' || f.level === 'N') && !known.has(f.id));
}

/**
 * `aspec migrate apply --all-pending` (CI only, serialized): apply pending migrations in merge order, each in one
 * transaction: normalize, check preconditions, apply, derive, check --strict, move to `applied/<seq>-<id>.yaml`,
 * append the changelog. A failing migration stays pending and stops the run (MI-003, MI-005).
 */
export async function applyPending(ws: Workspace, opts: ApplyOptions = {}): Promise<ApplyReport> {
  const b = (name: string) => { opts.boundary?.(name); crashBoundary(name); };
  const report: ApplyReport = { applied: [], findings: [] };
  const order = (opts.order ?? pendingOrder(ws)).slice(0, opts.limit ?? Infinity);
  let state = await loadState(ws);
  const manifest = manifestText(ws);
  let resolved: Map<string, Resolved> | undefined;
  for (const path of order) {
    const t0 = performance.now();
    b('migrate-apply-start');
    const text = ws.read(path);
    if (text === undefined) continue;
    const parsed = parseMigration(text);
    const m = parsed.migration;
    const stop = (findings: Finding[]) => { report.stopped = { path, findings }; report.findings.push(...findings); };
    if (!m || parsed.problems.length) { stop(parsed.problems.map((p) => miFinding('MI-001', path, p.change, { problem: p.message, pointer: p.pointer }))); break; }
    if (m.changes.some((c) => c.conflict)) { stop(m.changes.filter((c) => c.conflict).map((c) => miFinding('MI-019', path, c.id, { conflict: c.conflict!.id }))); break; }
    const prev = lastSeq(ws);
    const seq = seqString(Number(prev) + 1);
    const before = state;
    const r = await materialize(before, m, stampLabel(seq, m.ticket), resolved ? { beforeResolved: resolved } : {});
    b('migrate-apply-normalized');
    if (!r.ok) { stop(r.failures.map((f) => miFinding(f.code === 'unknown-op' || f.code === 'args' ? 'MI-001' : 'MI-003', path, f.change, { reason: f.message, ...(f.element ? { element: f.element } : {}) }))); break; }
    if (opts.check !== false) {
      const fs = await newBlockingFindings(before, r.state, manifest);
      if (fs.length) { stop([miFinding('MI-005', path, undefined, { rules: [...new Set(fs.map((f) => f.rule))].sort(codePointCompare) })]); break; }
    }
    b('migrate-apply-checked');
    const digest = treeDigest(r.state);
    const applied: Migration = { ...m, applied: { seq, base: prev, ...(opts.mergeCommits?.[path] ? { mergeCommit: opts.mergeCommits[path] } : {}), treeDigest: digest }, normalized: r.changes, derived: r.derived.prims };
    const appliedText = serializeMigration(applied);
    const appliedPath = `${APPLIED_DIR}/${seq}-${m.migration}.yaml`;
    const cl = readChangelog(ws);
    const entry: ChangelogEntry = {
      seq, migration: m.migration, ticket: m.ticket, title: m.title, ...(m.kind ? { kind: m.kind } : {}),
      ...(opts.mergeCommits?.[path] ? { mergeCommit: opts.mergeCommits[path] } : {}),
      sha256: sha256(appliedText), treeDigest: digest, elements: elementsOf(r.changes), endpoints: r.derived.endpoints,
    };
    const writes = touchedWrites(r.state, [...r.changes.flatMap((c) => c.prims.map((p) => p.file)), ...r.derived.prims.map((p) => p.file)]);
    writes.set(appliedPath, appliedText);
    writes.set(path, null);
    writes.set(CHANGELOG_PATH, serializeChangelog({ format: 1, entries: [...cl.entries, entry] }));
    b('migrate-apply-write');
    ws.writeAll(writes, 'migrate apply');
    b('migrate-apply-written');
    report.applied.push({ seq, migration: m.migration, path: appliedPath, ms: performance.now() - t0, endpoints: r.derived.endpoints, entities: r.derived.entities, stamped: r.derived.stamped.length });
    await opts.onApplied?.(seq, applied, [...writes.keys()].sort(codePointCompare));
    state = r.state;
    resolved = r.derived.resolved;
  }
  return report;
}

/**
 * Effective state (§6.5): the materialized tree plus pending migrations applied in memory, in merge order, with the
 * sequence numbers they will get.
 */
export async function effectiveState(ws: Workspace, opts: { order?: string[]; materialized?: TreeState } = {}): Promise<{ state: TreeState; pending: string[]; failures: ChangeFailure[]; lastId: string }> {
  let state = opts.materialized ? cloneState(opts.materialized) : await loadState(ws);
  const order = opts.order ?? pendingOrder(ws);
  let seq = Number(lastSeq(ws));
  const failures: ChangeFailure[] = [];
  let lastId = lastSeq(ws);
  for (const p of order) {
    const m = parseMigration(ws.read(p) ?? '').migration;
    if (!m) continue;
    seq++;
    const r = await materialize(state, m, stampLabel(seqString(seq), m.ticket));
    if (!r.ok) { failures.push(...r.failures); break; }
    state = r.state;
    lastId = m.migration;
  }
  return { state, pending: order, failures, lastId };
}

export interface VerifyResult { ok: boolean; findings: Finding[]; checked: string[]; ms: number }

/** MI-008: every applied migration's file hash equals the changelog. */
export function verifyHashes(ws: Workspace): Finding[] {
  const out: Finding[] = [];
  const refs = new Map(appliedRefs(ws).map((r) => [r.seq, r]));
  for (const e of readChangelog(ws).entries) {
    const r = refs.get(e.seq);
    const text = r ? ws.read(r.path) : undefined;
    if (text === undefined) out.push(miFinding('MI-008', `${APPLIED_DIR}/${e.seq}-${e.migration}.yaml`, undefined, { seq: e.seq, missing: true }));
    else if (sha256(text) !== e.sha256) out.push(miFinding('MI-008', r!.path, undefined, { seq: e.seq, expected: e.sha256, actual: sha256(text) }));
  }
  return out;
}

/**
 * `migrate verify --last`: the tree equals the previous tree plus the last applied migration, with derived values
 * recomputed independently (T5). `--full`: replay from the latest baseline (needs its tree: embedded or by commit).
 */
export async function verify(ws: Workspace, opts: { mode: 'last' | 'full'; baselineState?: TreeState } = { mode: 'last' }): Promise<VerifyResult> {
  const t0 = performance.now();
  const findings = verifyHashes(ws);
  const checked: string[] = [];
  const current = await loadState(ws);
  const entries = readChangelog(ws).entries;
  if (opts.mode === 'last') {
    const last = entries[entries.length - 1];
    if (!last || last.kind === 'baseline') {
      if (last && treeDigest(current) !== last.treeDigest) findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { seq: last.seq, reason: 'materialized tree differs from the baseline digest' }));
      return { ok: !findings.length, findings, checked, ms: performance.now() - t0 };
    }
    const m = readApplied(ws, last.seq)!;
    const prev = cloneState(current);
    const { applyChangePrims, invertPrims } = await import('./model.ts');
    const f1 = applyChangePrims(prev, invertPrims(m.derived ?? []), { check: true });
    const f2 = applyChangePrims(prev, invertPrims((m.normalized ?? []).flatMap((c) => c.prims)), { check: true });
    if (f1.length || f2.length) {
      findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { seq: last.seq, reason: 'the materialized tree is not the result of the last migration' }));
      return { ok: false, findings, checked, ms: performance.now() - t0 };
    }
    const prevEntry = entries[entries.length - 2];
    if (prevEntry && prevEntry.treeDigest !== treeDigest(prev)) findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { seq: prevEntry.seq, reason: 'previous tree digest mismatch' }));
    const ok = await replayOne(prev, m, findings);
    checked.push(last.seq);
    if (ok && treeDigest(prev) !== treeDigest(current)) findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { seq: last.seq, reason: 'replay differs from the materialized tree' }));
    return { ok: !findings.length, findings, checked, ms: performance.now() - t0 };
  }
  // full: from the latest baseline
  const bi = entries.map((e) => e.kind).lastIndexOf('baseline');
  if (bi < 0) { findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { reason: 'no baseline' })); return { ok: false, findings, checked, ms: performance.now() - t0 }; }
  const be = entries[bi]!;
  let s = opts.baselineState ? cloneState(opts.baselineState) : undefined;
  if (!s) {
    const bm = readApplied(ws, be.seq)!;
    if (bm.baseline?.files) {
      const { MemoryStore } = await import('../store/store.ts');
      const { loadTree } = await import('../layout/tree.ts');
      const { stateFromTree } = await import('../change/state.ts');
      s = stateFromTree(await loadTree(new MemoryStore({ ...bm.baseline.files, 'aspec.yaml': manifestText(ws) })));
    } else if (bm.baseline?.commit && ws.dir) {
      const { stateAtCommit } = await import('./history.ts');
      s = await stateAtCommit(ws.dir, bm.baseline.commit);
    }
  }
  if (!s) { findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { seq: be.seq, reason: 'baseline tree not available (embed it or record its commit)' })); return { ok: false, findings, checked, ms: performance.now() - t0 }; }
  if (treeDigest(s) !== be.treeDigest) findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { seq: be.seq, reason: 'baseline digest mismatch' }));
  let resolved: Map<string, Resolved> | undefined;
  for (const e of entries.slice(bi + 1)) {
    const m = readApplied(ws, e.seq);
    if (!m) { findings.push(miFinding('MI-008', `${APPLIED_DIR}/${e.seq}-${e.migration}.yaml`, undefined, { seq: e.seq, missing: true })); break; }
    if (m.kind === 'baseline') { if (treeDigest(s) !== e.treeDigest) findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { seq: e.seq, reason: 'baseline digest mismatch' })); continue; }
    const r = await replayOne(s, m, findings, resolved);
    if (!r) break;
    resolved = r;
    checked.push(e.seq);
    if (treeDigest(s) !== e.treeDigest) { findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { seq: e.seq, reason: 'replay differs from the recorded tree digest' })); break; }
  }
  if (!findings.length && treeDigest(s) !== treeDigest(current)) findings.push(miFinding('MI-011', CHANGELOG_PATH, undefined, { reason: 'materialized tree differs from the replayed changelog' }));
  return { ok: !findings.length, findings, checked, ms: performance.now() - t0 };
}

/** Replay one applied migration from its normalized form; derived values recomputed and compared with the record. */
async function replayOne(s: TreeState, m: Migration, findings: Finding[], beforeResolved?: Map<string, Resolved>): Promise<Map<string, Resolved> | undefined> {
  const before = cloneState(s);
  const r = replayNormalized(s, m.normalized ?? []);
  if (!r.ok) { findings.push(miFinding('MI-011', `${APPLIED_DIR}/${m.applied?.seq}-${m.migration}.yaml`, r.failed, { reason: 'normalized change does not replay' })); return undefined; }
  const d = derive(before, s, m.normalized ?? [], stampLabel(m.applied!.seq, m.ticket), beforeResolved ? { beforeResolved } : {});
  const { canonicalJson } = await import('../util/canon.ts');
  if (canonicalJson(d.prims) !== canonicalJson(m.derived ?? [])) findings.push(miFinding('MI-011', `${APPLIED_DIR}/${m.applied?.seq}-${m.migration}.yaml`, undefined, { reason: 'derived values differ from the recorded ones' }));
  return d.resolved;
}

export { posix };
