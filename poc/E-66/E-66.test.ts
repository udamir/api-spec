import { describe, it, expect } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '../../src/util/canon.ts';
import { stateToFiles, type TreeState } from '../../src/change/state.ts';
import { generateTree } from '../../test/harness/treeGen.ts';
import {
  MemWorkspace, DirWorkspace, initMigrations, applyPending, verify, readApplied, readChangelog, loadState, treeDigest, serializeMigration, pendingPaths, OPS,
  PENDING_DIR, type Workspace,
} from '../../src/migrate/index.ts';
import type { Migration } from '../../src/migrate/types.ts';
import { measure, note, tempDir, rmDir, REPO_ROOT } from '../lib.ts';
import { entityWs, mig, pendingOnHead, putPending } from '../E-63/fixture.ts';
import { genMigration, prng } from './gen.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { writeTree } from '../../test/harness/treeGen.ts';

const E = 'E-66';

const T3: [string, string, Record<string, unknown>][] = [
  ['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 }, in: ['CoreSymbol/read'] }],
  ['c2', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/description', value: 'Euro vs US dollar' }],
  ['c3', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols' }],
  ['c4', 'changeEndpoint', { endpoint: 'GET /api/v2/core/symbols', ops: [{ changeParameter: { in: 'query', name: 'limit', set: { schema: { maximum: 100 } } } }] }],
];

function filesOf(ws: MemWorkspace): string { return JSON.stringify(ws.toRecord()); }

function runChild(dir: string, env: Record<string, string>, mode = ''): Promise<{ paused?: string; code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    const c = spawn('npx', ['tsx', join(REPO_ROOT, 'poc/E-66/applyChild.ts'), dir, mode], { cwd: REPO_ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', out = '';
    let paused: string | undefined;
    c.stdout.on('data', (d) => { out += d; });
    c.stderr.on('data', (d) => {
      err += d;
      const m = /ASPEC_PAUSED (\S+)/.exec(err);
      if (m && !paused) { paused = m[1]; c.kill('SIGKILL'); }
    });
    c.on('exit', (code) => resolve({ ...(paused ? { paused } : {}), code, stdout: out }));
  });
}

async function cbridgeWs(): Promise<MemWorkspace> {
  const root = join(REPO_ROOT, 'test/fixtures/cbridge-entity/entity');
  const files: Record<string, string> = {};
  const walk = (rel: string) => {
    const r = spawnSync('find', [join(root, rel), '-type', 'f'], { encoding: 'utf8' });
    for (const f of r.stdout.split('\n').filter(Boolean)) files[f.slice(root.length + 1)] = readFileSync(f, 'utf8');
  };
  walk('');
  const ws = new MemWorkspace(files);
  await initMigrations(ws, { embed: false });
  return ws;
}

describe('E-66 migration apply and verify', () => {
  it('TC-E66-01 apply is deterministic: same tree and migration give the same bytes in two workspaces and in a fresh process', async () => {
    const a = await entityWs();
    const b = await entityWs();
    pendingOnHead(a, 'LB-123', 'symbol description', T3);
    pendingOnHead(b, 'LB-123', 'symbol description', T3);
    await applyPending(a, { check: false });
    await applyPending(b, { check: false });
    expect(filesOf(a)).toBe(filesOf(b));
    const dir = tempDir('aspec-e66-');
    try {
      const c = await entityWs();
      pendingOnHead(c, 'LB-123', 'symbol description', T3);
      writeTree(dir, c.toRecord());
      const r = await runChild(dir, {}, 'digest');
      expect(r.stdout).toContain(`DIGEST ${treeDigest(await loadState(a))} 000002`);
      expect(readFileSync(join(dir, 'migrations/changelog.yaml'), 'utf8')).toBe(a.read('migrations/changelog.yaml'));
    } finally { rmDir(dir); }
    measure(E, 'result_digest_darwin', treeDigest(await loadState(a)).slice(0, 16));
  });

  it.skip('TC-E66-01b same bytes on Linux and Windows (pending: only this darwin host is available; compare result_digest_darwin with the other platforms\' runs)', () => {});

  it('TC-E66-02 a failing precondition stops the apply: the migration stays pending, nothing is written (MI-003)', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-7', 'stale expectation', [{ id: 'c1', op: 'setFieldDoc', args: { entity: 'Lp', field: 'name', description: 'x' }, expect: [{ file: 'model/Lp/Lp.yaml', path: 'properties/name/maxLength', value: 32 }] }]);
    const before = filesOf(ws);
    const r = await applyPending(ws, { check: false });
    expect(r.applied).toEqual([]);
    expect(r.stopped!.findings.map((f) => [f.rule, f.identityPath])).toEqual([['MI-003', 'c1']]);
    expect(filesOf(ws)).toBe(before);
    // a target missing at apply time
    const ws2 = await entityWs();
    pendingOnHead(ws2, 'LB-8', 'missing target', [['c1', 'tightenField', { entity: 'Nope', field: 'x', set: { maxLength: 1 } }]]);
    const r2 = await applyPending(ws2, { check: false });
    expect(r2.stopped!.findings[0]!.rule).toBe('MI-003');
    expect(pendingPaths(ws2).length).toBe(1);
  });

  it('TC-E66-03 the normalized form is stored, and replay does not depend on how the operations are read', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-9', 'mixed formats', [...T3, ['c5', 'overlay', { actions: [{ target: '$.components.schemas.Lp.properties.name', update: { maxLength: 32 } }] }]]);
    await applyPending(ws, { check: false });
    const m = readApplied(ws, '000002')!;
    expect(m.normalized!.length).toBe(5);
    expect(m.derived!.length).toBeGreaterThan(0);
    expect(m.applied).toMatchObject({ seq: '000002', base: '000001' });
    // a later aspec version without the overlay reader (and without versionEndpoint) still verifies: replay uses primitives
    const saved = [OPS.get('overlay')!, OPS.get('versionEndpoint')!];
    OPS.delete('overlay'); OPS.delete('versionEndpoint');
    try {
      const v = await verify(ws, { mode: 'full' });
      expect(v.findings).toEqual([]);
    } finally { OPS.set('overlay', saved[0]!); OPS.set('versionEndpoint', saved[1]!); }
  });

  it('TC-E66-04 replay from the baseline equals the materialized tree after 1,000 migrations', async () => {
    const N = Number(process.env.E66_MIGRATIONS ?? 1000);
    const ws = await entityWs({ embed: true });
    let s: TreeState = await loadState(ws);
    const r = prng(66);
    const g = { k: 0 };
    const order: string[] = [];
    let ops = 0;
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      const m = await genMigration(s, r, g, 3);
      const mm = mig(`LB-${1000 + i}`, `generated ${String(i).padStart(4, '0')}`, m.changes, '');
      order.push(putPending(ws, mm));
      ops += m.changes.length;
      s = m.state;
    }
    const tGen = performance.now() - t0;
    const t1 = performance.now();
    const rep = await applyPending(ws, { check: false, order });
    const tApply = performance.now() - t1;
    expect(rep.stopped).toBeUndefined();
    expect(rep.applied.length).toBe(N);
    const t2 = performance.now();
    const v = await verify(ws, { mode: 'full' });
    const tVerify = performance.now() - t2;
    expect(v.findings).toEqual([]);
    expect(v.checked.length).toBe(N);
    const last = await verify(ws, { mode: 'last' });
    expect(last.ok).toBe(true);
    measure(E, 'replay_migrations', N);
    measure(E, 'replay_operations', ops);
    measure(E, 'generate_ms', Math.round(tGen));
    measure(E, 'apply_all_ms', Math.round(tApply));
    measure(E, 'apply_ms_per_migration', Math.round(tApply / N * 10) / 10);
    measure(E, 'verify_full_ms', Math.round(tVerify));
    measure(E, 'verify_last_ms', Math.round(last.ms));
    measure(E, 'applied_dir_bytes', ws.list('migrations').reduce((n, p) => n + (ws.read(p)?.length ?? 0), 0));
    note(E, `Replay from the baseline after ${N} applied migrations (${ops} operations) reproduces the materialized tree and every recorded tree digest and derived value; verify --full took ${Math.round(tVerify)} ms on the entity tree.`);
  }, 1_800_000);

  it('TC-E66-05 crash safety at every boundary of apply: the tree is before or after, never between; a rerun completes', async () => {
    const template = await entityWs({ embed: false });
    pendingOnHead(template, 'LB-123', 'symbol description', T3);
    const before = treeDigest(await loadState(template));
    const done = template.clone();
    await applyPending(done, { check: false });
    const after = treeDigest(await loadState(done));
    const tr = template.toRecord(), dr = done.toRecord();
    const writes = [...new Set([...Object.keys(tr), ...Object.keys(dr)])].filter((p) => tr[p] !== dr[p]).length;
    const boundaries = ['migrate-apply-start', 'migrate-apply-normalized', 'migrate-apply-checked', 'migrate-apply-write', 'txn-prepared', 'txn-backup', 'txn-applying',
      ...Array.from({ length: writes }, (_, i) => [`txn-op-${i}-written`, `txn-op-${i}`]).flat(), 'txn-committed', 'txn-cleaned', 'migrate-apply-written'];
    let hit = 0, beforeCount = 0, afterCount = 0;
    const missed: string[] = [];
    for (const b of boundaries) {
      const dir = tempDir('aspec-e66c-');
      try {
        writeTree(dir, template.toRecord());
        const r = await runChild(dir, { ASPEC_PAUSE_AT: b });
        if (!r.paused) { missed.push(b); continue; }
        hit++;
        const ws = new DirWorkspace(dir);
        ws.recover();
        const d = treeDigest(await loadState(ws));
        expect([before, after], b).toContain(d);
        const cl = readChangelog(ws).entries.length;
        if (d === before) { beforeCount++; expect(cl, b).toBe(1); expect(pendingPaths(ws).length, b).toBe(1); }
        else { afterCount++; expect(cl, b).toBe(2); expect(pendingPaths(ws).length, b).toBe(0); }
        await applyPending(ws, { check: false });
        expect(treeDigest(await loadState(ws)), b).toBe(after);
        expect((await verify(ws, { mode: 'last' })).ok, b).toBe(true);
      } finally { rmDir(dir); }
    }
    // a deleted file (the pending migration) has no temporary-file boundary
    expect(missed.every((b) => /^txn-op-\d+-written$/.test(b)), missed.join(',')).toBe(true);
    expect(missed.length).toBeLessThanOrEqual(1);
    measure(E, 'crash_boundaries_hit', hit);
    measure(E, 'crash_files_written', writes);
    measure(E, 'crash_recovered_to_before', beforeCount);
    measure(E, 'crash_recovered_to_after', afterCount);
    note(E, `Crash safety: killed at ${hit} boundaries of migrate apply (normalize, check, journal prepare/backup/applying, every file write and rename, commit, cleanup); after recovery the tree, the applied file, the pending file and the changelog were always all before (${beforeCount}) or all after (${afterCount}), and a rerun completed with verify --last passing. The fix transaction's journal (src/txn/journal.ts) covers the whole write set of one migration.`);
  }, 1_800_000);

  it('TC-E66-06 apply time per migration on the cBridge entity tree (H4)', async () => {
    const ws = await cbridgeWs();
    pendingOnHead(ws, 'LB-1', 'cbridge change', [
      ['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 }, in: ['CoreSymbol/read'] }],
      ['c2', 'loosenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 128 } }],
      ['c3', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ setSummary: 'List core symbols' }] }],
    ]);
    const t0 = performance.now();
    const r = await applyPending(ws, { check: false });
    const ms = performance.now() - t0;
    expect(r.stopped).toBeUndefined();
    pendingOnHead(ws, 'LB-2', 'cbridge change 2', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Name' }]]);
    const t1 = performance.now();
    const r2 = await applyPending(ws, { check: true });
    const msChecked = performance.now() - t1;
    expect(r2.applied.length).toBe(1);
    measure(E, 'cbridge_operations', (await loadState(ws)).files.size);
    measure(E, 'cbridge_apply_ms', Math.round(ms));
    measure(E, 'cbridge_apply_with_check_ms', Math.round(msChecked));
    measure(E, 'cbridge_endpoints_stamped', r.applied[0]!.endpoints.length);
  });

  it('TC-E66-07 apply time per migration on the 5,000-operation tree', async () => {
    const ops = Number(process.env.E27_OPS ?? 5000);
    const files = Object.fromEntries(generateTree({ operations: ops, schemaFiles: Number(process.env.E27_SCHEMAS ?? 1500), seed: 66 }));
    const ws = new MemWorkspace(files);
    const t0 = performance.now();
    await initMigrations(ws, {});
    const tInit = performance.now() - t0;
    const s = await loadState(ws);
    const ep = [...(await import('../../src/migrate/index.ts')).endpointsOf(s).values()][0]!;
    pendingOnHead(ws, 'LB-1', 'big tree change', [['c1', 'changeEndpoint', { endpoint: ep.key, ops: [{ setSummary: 'Changed by a migration' }] }]]);
    const t1 = performance.now();
    const r = await applyPending(ws, { check: false });
    const ms = performance.now() - t1;
    expect(r.applied.length).toBe(1);
    measure(E, 'big_tree_operations', ops);
    measure(E, 'big_tree_files', s.files.size);
    measure(E, 'big_tree_baseline_ms', Math.round(tInit));
    measure(E, 'big_tree_apply_ms', Math.round(ms));
    note(E, `Apply on the ${ops}-operation tree: ${Math.round(ms)} ms per migration (load, normalize, derive with every endpoint resolved twice, write); the resolved-endpoint pass for stamps dominates and is cached across migrations of one apply run.`);
  }, 600_000);

  it('TC-E66-08 verify detects drift (MI-011) and modified applied migrations (MI-008)', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-1', 'x', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'x' }]]);
    await applyPending(ws, { check: false });
    expect((await verify(ws, { mode: 'last' })).ok).toBe(true);
    const drift = ws.clone();
    const f = 'api/model/Lp/Lp.yaml';
    drift.files.set(f, drift.read(f)!.replace('maxLength: 64', 'maxLength: 65'));
    expect((await verify(drift, { mode: 'last' })).findings.map((x) => x.rule)).toContain('MI-011');
    expect((await verify(drift, { mode: 'full' })).findings.map((x) => x.rule)).toContain('MI-011');
    const tampered = ws.clone();
    const ap = tampered.list('migrations/applied').find((p) => p.includes('000002'))!;
    tampered.files.set(ap, tampered.read(ap)!.replace('title: x', 'title: y'));
    expect((await verify(tampered, { mode: 'last' })).findings.map((x) => x.rule)).toContain('MI-008');
    void sha256; void existsSync; void stateToFiles; void entityTreeFiles; void serializeMigration; void PENDING_DIR;
    const w: Workspace = ws; void w; const mm: Migration | undefined = undefined; void mm;
  });
});
