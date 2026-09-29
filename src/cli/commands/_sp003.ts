/**
 * `fix --only SP-003 (--plan | --write)` (HLD §3.3 "Placement stability", §5.1 gate modes; DD §6.13.9). Track C's
 * planner does not handle SP-003, so the fix command delegates here: the sync core re-runs from the previous base (found
 * in the history of the sync record) to the recorded input on the current tree, which re-derives the placement
 * migrations of the last sync, then
 * `applyPlacementMigration` applies the non-optional ones under gate `planned` through the journaled apply.
 * No `register`: this file is a helper of `fix.ts`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FsStore } from '../../store/store.ts';
import { loadManifest, withDefaults } from '../../layout/manifest.ts';
import { applyPlacementMigration, sp003Finding, syncCore } from '../../split/sync/index.ts';
import { baseStoreFromManifest } from '../../split/store.ts';
import type { SyncRecord } from '../../split/syncRecord.ts';
import type { ExitCondition } from '../../report/types.ts';
import type { Report } from '../../report/envelope.ts';
import { git } from '../../vcs/git.ts';
import { report, UsageError } from '../context.ts';

export async function sp003Fix(dir: string, o: { plan?: boolean; write?: boolean }, args: string[]): Promise<Report> {
  const cwd = resolve(dir);
  const top = (await git(cwd, ['rev-parse', '--show-toplevel'], { allowFail: true })).stdout.trim() || cwd;
  const mp = join(top, 'apispectree.yaml');
  const manifest = (existsSync(mp) ? loadManifest(readFileSync(mp, 'utf8')).manifest : undefined) ?? withDefaults({ name: 'api' });
  const root = manifest.layout.root.replace(/\/$/, '');
  const recPath = join(top, root, 'upstream', `${manifest.split.source}.sync.json`);
  const record = existsSync(recPath) ? (JSON.parse(readFileSync(recPath, 'utf8')) as SyncRecord) : undefined;
  const input = manifest.split.input ?? record?.input.origin;
  if (!record?.base) throw new UsageError('SP-003 needs a synced tree (a sync record with a base); run apicli split --sync first');
  if (!input) throw new UsageError('SP-003: no upstream input (set split.input in the manifest)');
  // the migrations of the last sync: re-run the sync core from the previous base to the recorded input on the current
  // tree (a dry-run sync against the recorded base finds none, because base and input are then the same contract)
  const recRel = `${root}/upstream/${manifest.split.source}.sync.json`;
  const log = (await git(top, ['log', '--format=%H', '--', recRel], { allowFail: true })).stdout.split('\n').filter(Boolean);
  let prev: SyncRecord['base'] | undefined;
  for (const h of log) {
    const r = await git(top, ['show', `${h}:${recRel}`], { allowFail: true });
    let rr: SyncRecord | undefined;
    try { rr = r.code === 0 ? (JSON.parse(r.stdout) as SyncRecord) : undefined; } catch { rr = undefined; }
    if (rr?.base && rr.base.sha256 !== record.base.sha256) { prev = rr.base; break; }
  }
  const files = new Map<string, string>();
  const fs = new FsStore(top);
  for (const p of [...await fs.list(root), 'apispectree.yaml']) if (!p.startsWith(`${root}/upstream/`)) { const b = await fs.read(p); if (b) files.set(p, Buffer.from(b).toString('utf8')); }
  if (!prev) return report({ command: 'fix', arguments: args, findings: [], extra: { data: { sp003: 'no earlier sync with a different base in the history of the record; nothing to migrate' } } });
  const store = baseStoreFromManifest(manifest);
  if (!store) throw new UsageError('split.baseStore is not configured');
  let baseBytes: Uint8Array;
  try { baseBytes = await store.get(prev); } catch (e) { return report({ command: 'fix', arguments: args, findings: [], conditions: ['missing'], extra: { data: { sp003: `previous base unavailable: ${(e as Error).message}` } } }); }
  const core = await syncCore({ root, manifest, O: files, baseBytes, input: { store: new FsStore(top, { refuseSymlinks: true }), entry: input } });
  if (core.stopped) return report({ command: 'fix', arguments: args, findings: core.findings, conditions: ['findings'], extra: { data: { sp003: { stopped: core.stopped } } } });
  const all = core.pinned.migrations;
  const migrations = all.filter((m) => !m.optional);
  const findings = all.map((m) => sp003Finding(m, []));
  const res = await applyPlacementMigration({ cwd: top, files, root, migrations, write: !!o.write });
  const conditions: ExitCondition[] = [];
  if (!res.gate.ok) conditions.push('findings');
  const planned = res.planned.map((p) => ({ type: p.type, detail: p }));
  return report({
    command: 'fix', arguments: args, findings: o.write && res.applied ? [] : findings, conditions,
    extra: {
      planned, applied: res.applied ? migrations.map((m) => m.id) : [],
      plan: migrations.map((m) => ({ id: m.id, action: 'move' as const, files: [...res.writes.keys()].sort().map((path) => ({ path })), resolves: findings.filter((f) => f.identityPath?.includes(m.component)).map((f) => f.id) })),
      data: {
        transaction: { status: res.applied ? 'applied' : o.write ? 'not-applied' : 'planned', gate: { ok: res.gate.ok, mode: res.gate.mode, differences: res.gate.differences.length } },
        newNames: res.newNames, removedNames: res.removedNames, skipped: res.skipped, migrations: all,
        ...(res.newNames.length ? { breaking: 'new public model names are breaking for generated clients' } : {}),
      },
    },
  });
}
