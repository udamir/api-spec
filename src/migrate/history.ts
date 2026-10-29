/**
 * Applied migrations, the changelog and states in history (Migrations design §2, §6.5, §9.3; §12.3 P12).
 */
import { spawnSync } from 'node:child_process';
import { posix } from 'node:path';
import { codePointCompare, sha256 } from '../util/canon.ts';
import { MemoryStore } from '../store/store.ts';
import { loadTree } from '../layout/tree.ts';
import { cloneState, stateFromTree, type TreeState } from '../change/state.ts';
import type { Changelog, ChangelogEntry, Migration } from './types.ts';
import { parseChangelog, parseMigration, seqString } from './file.ts';
import { applyChangePrims, invertPrims } from './model.ts';
import { APPLIED_DIR, ARCHIVE_DIR, canonicalState, CHANGELOG_PATH, loadState, MANIFEST, PENDING_DIR, treeDigest, type Workspace } from './workspace.ts';

export interface AppliedRef { seq: string; id: string; path: string }

export function appliedRefs(ws: Workspace): AppliedRef[] {
  const out: AppliedRef[] = [];
  for (const dir of [ARCHIVE_DIR, APPLIED_DIR]) {
    for (const p of ws.list(dir)) {
      const m = /^(\d{6})-(.+)\.yaml$/.exec(posix.basename(p));
      if (m) out.push({ seq: m[1]!, id: m[2]!, path: p });
    }
  }
  return out.sort((a, b) => codePointCompare(a.seq, b.seq));
}

export function readChangelog(ws: Workspace): Changelog { return parseChangelog(ws.read(CHANGELOG_PATH)); }

export function lastSeq(ws: Workspace): string {
  const c = readChangelog(ws);
  return c.entries.length ? c.entries[c.entries.length - 1]!.seq : seqString(0);
}

export function readApplied(ws: Workspace, seq: string): Migration | undefined {
  const r = appliedRefs(ws).find((x) => x.seq === seq);
  if (!r) return undefined;
  return parseMigration(ws.read(r.path)!).migration;
}

export function pendingPaths(ws: Workspace): string[] { return ws.list(PENDING_DIR).filter((p) => p.endsWith('.yaml')); }

export function readPending(ws: Workspace, path?: string): { path: string; migration: Migration } | undefined {
  const p = path ?? pendingPaths(ws)[0];
  if (!p) return undefined;
  const text = ws.read(p);
  if (text === undefined) return undefined;
  const m = parseMigration(text).migration;
  return m ? { path: p, migration: m } : undefined;
}

export function appliedHash(text: string): string { return sha256(text); }

/** Entries applied after `seq` (exclusive), in order. */
export function entriesAfter(ws: Workspace, seq: string): ChangelogEntry[] {
  return readChangelog(ws).entries.filter((e) => codePointCompare(e.seq, seq) > 0);
}

/**
 * The tree after migration `seq`, reconstructed from the materialized tree by undoing every later applied migration
 * (its derived values, then its changes, from the recorded primitives). Checked against the changelog digest.
 */
export async function reconstruct(ws: Workspace, seq: string, current?: TreeState): Promise<{ state?: TreeState; error?: string }> {
  const s = current ? cloneState(current) : await loadState(ws);
  const later = entriesAfter(ws, seq).reverse();
  for (const e of later) {
    const m = readApplied(ws, e.seq);
    if (!m) return { error: `applied migration ${e.seq} not found` };
    if (m.kind === 'baseline') return { error: `cannot reconstruct before baseline ${e.seq}` };
    let f = applyChangePrims(s, invertPrims(m.derived ?? []), { check: true });
    if (f.length) return { error: `derived values of ${e.seq} do not undo (${f[0]!.reason} ${f[0]!.prim.file})` };
    f = applyChangePrims(s, invertPrims((m.normalized ?? []).flatMap((c) => c.prims)), { check: true });
    if (f.length) return { error: `changes of ${e.seq} do not undo (${f[0]!.reason} ${f[0]!.prim.file} ${f[0]!.prim.path})` };
  }
  const entry = readChangelog(ws).entries.find((e) => e.seq === seq);
  if (entry && entry.treeDigest !== treeDigest(s)) return { error: `reconstructed tree of ${seq} does not match the changelog digest` };
  return { state: s };
}

// ---------------------------------------------------------------------------------------------------------------
// git history (P12: old base from the commit that materialized it)

function gitOut(dir: string, args: string[]): { code: number; stdout: string } {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { code: r.status ?? 1, stdout: r.stdout ?? '' };
}

/** The commit that added `migrations/applied/<seq>-*.yaml` (the bot commit that materialized it). */
export function materializingCommit(dir: string, seq: string, ref = 'HEAD'): string | undefined {
  const r = gitOut(dir, ['log', '--format=%H', '--diff-filter=A', ref, '--', `${APPLIED_DIR}/${seq}-*.yaml`]);
  const shas = r.stdout.trim().split('\n').filter(Boolean);
  return shas[shas.length - 1];
}

/** State of the API tree at a commit (read from git objects, no checkout). */
export async function stateAtCommit(dir: string, commit: string): Promise<TreeState> {
  const ls = gitOut(dir, ['ls-tree', '-r', '--name-only', '-z', commit]);
  const files: Record<string, string> = {};
  for (const p of ls.stdout.split('\0').filter(Boolean)) {
    if (p.startsWith('migrations/') || p.startsWith('.aspec/') || p === '.gitkeep' || p.startsWith('templates/') || p.startsWith('.gitlab')) continue;
    files[p] = gitOut(dir, ['show', `${commit}:${p}`]).stdout;
  }
  if (!files[MANIFEST]) throw new Error(`no ${MANIFEST} at ${commit}`);
  return canonicalState(stateFromTree(await loadTree(new MemoryStore(files))));
}

/** Old base by history (P12), falling back to reconstruction by undo. */
export async function baseState(ws: Workspace, seq: string, opts: { ref?: string; current?: TreeState } = {}): Promise<{ state?: TreeState; via: 'git' | 'undo'; error?: string }> {
  if (ws.dir) {
    const c = materializingCommit(ws.dir, seq, opts.ref ?? 'HEAD');
    if (c) {
      const s = await stateAtCommit(ws.dir, c);
      const entry = readChangelog(ws).entries.find((e) => e.seq === seq);
      if (!entry || entry.treeDigest === treeDigest(s)) return { state: s, via: 'git' };
    }
  }
  const r = await reconstruct(ws, seq, opts.current);
  return r.state ? { state: r.state, via: 'undo' } : { via: 'undo', error: r.error ?? 'unknown' };
}

/** First-parent merge order of pending migrations on a branch (§6.1 step 4); alphabetical without git. */
export function pendingOrder(ws: Workspace, ref = 'HEAD'): string[] {
  const pend = pendingPaths(ws);
  if (!ws.dir || pend.length < 2) return pend;
  const r = gitOut(ws.dir, ['log', '--first-parent', '-m', '--reverse', '--format=%H', '--name-only', '--diff-filter=A', ref, '--', PENDING_DIR]);
  const order: string[] = [];
  for (const line of r.stdout.split('\n')) if (line.startsWith(PENDING_DIR + '/') && pend.includes(line) && !order.includes(line)) order.push(line);
  for (const p of pend) if (!order.includes(p)) order.push(p);
  return order;
}
