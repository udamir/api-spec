import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { canonicalJson } from '../../src/util/canon.ts';
import { generateTree, writeTree } from '../../test/harness/treeGen.ts';
import {
  MemWorkspace, DirWorkspace, initMigrations, buildPreview, writePreview, renderMarkdown, renderJson, watchPreview, migrateCheck, migrateFix, migrateNew, addOperation,
  runWriter, migrateShow, compile, loadState, treeDigest, diffToChanges, readPending, serializeMigration, endpointsOf, PENDING_DIR,
} from '../../src/migrate/index.ts';
import type { Change } from '../../src/migrate/types.ts';
import { measure, note, tempDir, rmDir, REPO_ROOT } from '../lib.ts';
import { entityWs, mig, pendingOnHead, putPending, H6_TASKS } from '../E-63/fixture.ts';
import { USE_CASES } from '../E-64/usecases.ts';

const E = 'E-65';
type C = [string, string, Record<string, unknown>];
const units: { id: string; changes: C[] }[] = [...USE_CASES.map((u) => ({ id: u.id, changes: u.migrations[0]! })), ...H6_TASKS.map((t) => ({ id: t.id, changes: t.changes }))];

const POS: Record<string, string[]> = {
  addField: ['entity', 'field'], exposeField: ['view', 'field'], renameEntity: ['from', 'to'], versionEndpoint: ['endpoint'], moveEndpoint: ['endpoint', 'to'],
  setExample: ['entity', 'record'], createEndpoint: ['route'], changeEndpoint: ['endpoint'], requireField: ['view', 'field'], tightenInView: ['view', 'field'],
};
/** The command line an author types for a change (`aspec migrate add-field CoreSymbol description --schema '{…}'`). */
function argvOf(op: string, args: Record<string, unknown>): { cmd: string; argv: string[] } {
  const cmd = op.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  const pos = POS[op] ?? [];
  const argv: string[] = pos.map((k) => String(args[k]));
  for (const [k, v] of Object.entries(args)) if (!pos.includes(k)) argv.push(`--${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, JSON.stringify(v));
  return { cmd, argv };
}

function h4Files(): Record<string, string> {
  const root = join(REPO_ROOT, 'test/fixtures/cbridge-entity/entity');
  const files: Record<string, string> = {};
  for (const f of spawnSync('find', [root, '-type', 'f'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)) files[f.slice(root.length + 1)] = readFileSync(f, 'utf8');
  return files;
}

describe('E-65 migration authoring and preview', () => {
  it('TC-E65-01 every H6 task and use case written with migrate commands and by editing the file give the same migration', async () => {
    let commands = 0;
    for (const u of units) {
      const a = await entityWs();
      migrateNew(a, { title: `${u.id} by commands`, branch: `feature/LB-500-${u.id.toLowerCase()}` });
      for (const [, op, args] of u.changes) {
        const { cmd, argv } = argvOf(op, args);
        const r = await runWriter(a, cmd, argv);
        expect(r.findings.filter((f) => f.level === 'E'), `${u.id} ${cmd}`).toEqual([]);
        commands++;
      }
      const byCmd = readPending(a)!.migration;
      const b = await entityWs();
      putPending(b, mig('LB-500', `${u.id} by file`, u.changes, '000001'));
      const byFile = readPending(b)!.migration;
      expect(byCmd.changes.map((c) => [c.id, c.op, canonicalJson(c.args)]), u.id).toEqual(byFile.changes.map((c) => [c.id, c.op, canonicalJson(c.args)]));
      const base = await loadState(a);
      expect(treeDigest((await compile(base, byCmd.changes)).state)).toBe(treeDigest((await compile(base, byFile.changes)).state));
    }
    measure(E, 'units_written_both_ways', units.length);
    measure(E, 'writer_commands', commands);
  });

  it('TC-E65-02 preview generation is deterministic', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-123', 'symbol description', USE_CASES.find((u) => u.id === 'UC-31')!.migrations[0]!);
    const a = await buildPreview(ws);
    const b = await buildPreview(ws);
    expect(renderJson(a.report)).toBe(renderJson(b.report));
    expect(renderMarkdown(a.report)).toBe(renderMarkdown(b.report));
    expect(a.bundles).toEqual(b.bundles);
    expect(a.resultDigest).toBe(b.resultDigest);
    expect(a.reportDigest).toBe(b.reportDigest);
  });

  it('TC-E65-03 preview --watch regenerates on every save of the migration (cBridge H4, target under 2 s)', async () => {
    const dir = tempDir('aspec-e65-');
    try {
      const mem = new MemWorkspace(h4Files());
      await initMigrations(mem, {});
      pendingOnHead(mem, 'LB-1', 'watch', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Name 0' }]]);
      writeTree(dir, mem.toRecord());
      const ws = new DirWorkspace(dir) as DirWorkspace & { dir: string };
      const path = join(dir, readPending(ws)!.path);
      const times: number[] = [];
      let resolveNext: ((ms: number) => void) | undefined;
      let saved = 0;
      const stop = watchPreview(ws, (pv, ms) => { if (pv instanceof Error) throw pv; if (resolveNext) { resolveNext(performance.now() - saved); resolveNext = undefined; } void ms; });
      try {
        for (let i = 1; i <= 4; i++) {
          const wait = new Promise<number>((r) => { resolveNext = r; });
          const text = readFileSync(path, 'utf8').replace(/Name \d+/, `Name ${i}`);
          saved = performance.now();
          writeFileSync(path, text);
          times.push(await wait);
        }
      } finally { stop(); }
      const pv = JSON.parse(readFileSync(join(dir, '.aspec/preview/.preview.json'), 'utf8')) as { files: Record<string, string> };
      expect(Object.keys(pv.files).length).toBeGreaterThan(500);
      expect(statSync(join(dir, '.aspec/preview/api/openapi.yaml')).mode & 0o222).toBe(0);
      const warm = times.slice(1);
      const max = Math.max(...warm);
      measure(E, 'watch_cbridge_ms', times.map((t) => Math.round(t)));
      measure(E, 'watch_cbridge_warm_max_ms', Math.round(max));
      note(E, `preview --watch on cBridge (H4, ${Object.keys(pv.files).length} files): ${times.map((t) => Math.round(t)).join(', ')} ms from save to a regenerated .aspec/preview/ (first run cold); target under 2 s ${max < 2000 ? 'met' : 'not met'} on this (shared, loaded) machine.`);
      expect(max).toBeLessThan(10_000);
    } finally { rmDir(dir); }
  }, 300_000);

  it('TC-E65-04 preview of the 5,000-operation tree (target under 30 s)', async () => {
    const ops = Number(process.env.E27_OPS ?? 5000);
    const ws = new MemWorkspace(Object.fromEntries(generateTree({ operations: ops, schemaFiles: Number(process.env.E27_SCHEMAS ?? 1500), seed: 65 })));
    await initMigrations(ws, {});
    const s = await loadState(ws);
    const eps = [...endpointsOf(s).values()].slice(0, 3);
    pendingOnHead(ws, 'LB-1', 'big', eps.map((e, i) => [`c${i + 1}`, 'changeEndpoint', { endpoint: e.key, ops: [{ setSummary: `Changed ${i}` }] }] as C));
    const t0 = performance.now();
    const pv = await buildPreview(ws, { base: s, classify: false, bundles: false });
    const ms = performance.now() - t0;
    expect(pv.report.endpoints.length).toBe(3);
    measure(E, 'preview_big_tree_ms', Math.round(ms));
    measure(E, 'preview_big_tree_timings', Object.fromEntries(Object.entries(pv.timings).map(([k, v]) => [k, Math.round(v)])));
    note(E, `Preview (result tree and change report, no bundles) on the ${ops}-operation tree: ${Math.round(ms)} ms (target under 30 s ${ms < 30_000 ? 'met' : 'not met'}).`);
    expect(ms).toBeLessThan(120_000);
  }, 600_000);

  it('TC-E65-05 findings on the result are mapped to the change IDs that produced the elements', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-2', 'mapped findings', [
      ['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'x' }],
      ['c2', 'addField', { entity: 'Schedule', field: 'region', schema: { type: 'string' } }],
      ['c3', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ changeParameter: { in: 'query', name: 'limit', set: { required: true } } }] }],
      ['c4', 'jsonPatch', { file: 'paths/v1/lps/getApiV1Lps.yaml', ops: [{ op: 'replace', path: '/responses/200/content/application~1json/schema/items/$ref', value: '../../../model/Lp/views/gone.yaml' }] }],
    ]);
    const f = (await migrateCheck(ws)).findings.filter((x) => x.level === 'E');
    const by = (r: string) => [...new Set(f.filter((x) => x.rule === r).map((x) => x.identityPath))];
    expect(by('MI-007')).toEqual(['c2']);
    expect(by('MI-006')).toContain('c3');
    expect(by('MI-005')).toContain('c4');
    expect(f.every((x) => x.identityPath)).toBe(true);
  });

  it('TC-E65-06 safe fixes are written as operations: versionEndpoint for an endpoint-local breaking change, no-effect changes dropped, positional patches as selectors', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-3', 'fixable', [
      ['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ changeParameter: { in: 'query', name: 'limit', set: { required: true } } }] }],
      ['c2', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Unique per tenant, case-insensitive' }],
      ['c3', 'jsonPatch', { file: 'paths/v1/lps/postApiV1Lps.yaml', ops: [{ op: 'add', path: '/description', value: 'Creates an LP' }] }],
    ]);
    const r = await migrateFix(ws, { write: true });
    note(E, 'An added x- extension on an operation is classified unclassified, which the breaking-change rule (track R breakingEndpoints) treats as breaking: MI-006 then asks for a new version for an x-internal: true flag. Extensions need a policy (annotation by default, or a configurable list).');
    expect(r.applied).toEqual(expect.arrayContaining(['drop c2', 'version GET /api/v1/core/symbols as c4']));
    const m = readPending(ws)!.migration;
    expect(m.changes.map((c) => [c.id, c.op])).toEqual([['c4', 'versionEndpoint'], ['c1', 'changeEndpoint'], ['c3', 'jsonPatch']]);
    expect(m.changes[1]!.args.endpoint).toBe('GET /api/v2/core/symbols');
    expect(r.findingsAfter!.filter((f) => f.rule === 'MI-006' || f.rule === 'MI-014')).toEqual([]);
    // positional JSON Patch rewritten to identity selectors
    const ws2 = await entityWs();
    pendingOnHead(ws2, 'LB-4', 'positional', [['c1', 'jsonPatch', { file: 'paths/v1/core/symbols/getApiV1CoreSymbols.yaml', ops: [{ op: 'add', path: '/parameters/2/description', value: 'Rows to skip' }] }]]);
    const r2 = await migrateFix(ws2, { write: true });
    expect(r2.applied).toEqual(['selectors c1']);
    expect(JSON.stringify(readPending(ws2)!.migration.changes[0]!.args)).toContain('@[in=query,name=skip]');
  });

  it('TC-E65-07 consecutive operations on one element are merged; a writer edits the author\'s own earlier operation in place', async () => {
    const ws = await entityWs();
    migrateNew(ws, { title: 'description', ticket: 'LB-5' });
    const a = await addOperation(ws, 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 } });
    const b = await addOperation(ws, 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 1024 } });
    expect([a.mode, b.mode]).toEqual(['appended', 'edited']);
    expect(readPending(ws)!.migration.changes.map((c) => (c.args.schema as { maxLength: number }).maxLength)).toEqual([1024]);
    const ws2 = await entityWs();
    pendingOnHead(ws2, 'LB-6', 'consecutive', [
      ['c1', 'addField', { entity: 'Lp', field: 'region', schema: { type: 'string' } }],
      ['c2', 'setFieldDoc', { entity: 'Lp', field: 'region', description: 'Region code' }],
      ['c3', 'tightenField', { entity: 'Lp', field: 'name', set: { maxLength: 40 } }],
      ['c4', 'tightenField', { entity: 'Lp', field: 'name', set: { minLength: 2 } }],
      ['c5', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/name', value: 'EUR/USD' }],
    ]);
    const before = treeDigest((await compile(await loadState(ws2), readPending(ws2)!.migration.changes)).state);
    const r = await migrateFix(ws2, { write: true });
    expect(r.applied).toEqual(expect.arrayContaining(['merge c2 into c1', 'merge c4 into c3']));
    const m = readPending(ws2)!.migration;
    expect(m.changes.map((c) => c.id)).toEqual(['c1', 'c3', 'c5']);
    expect(m.changes[0]!.args.schema).toEqual({ type: 'string', description: 'Region code' });
    expect(treeDigest((await compile(await loadState(ws2), m.changes)).state)).toBe(before);
  });

  it('TC-E65-08 MI-017 on remove plus add of the same schema', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-7', 'rename by hand', [['c1', 'removeField', { entity: 'LpSymbol', field: 'markup', force: true }], ['c2', 'addField', { entity: 'LpSymbol', field: 'margin', schema: { type: 'number', minimum: 0 } }]]);
    const f = (await migrateCheck(ws, { rules: { check: false, breaking: false, examples: false } })).findings;
    expect(f.filter((x) => x.rule === 'MI-017').map((x) => [x.identityPath, x.expected])).toEqual([['c2', 'renameField']]);
  });

  it('TC-E65-09 MI-018 on a hand-edited preview; preview files are read-only', async () => {
    const dir = tempDir('aspec-e65p-');
    try {
      const ws = await entityWs();
      pendingOnHead(ws, 'LB-8', 'x', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'x' }]]);
      const pv = await buildPreview(ws, { classify: false });
      writePreview(dir, pv, { manifest: ws.read('aspec.yaml')! });
      const f = join(dir, '.aspec/preview/api/model/Lp/Lp.yaml');
      expect(statSync(f).mode & 0o222).toBe(0);
      expect(() => writeFileSync(f, 'x: 1\n')).toThrow();
      expect(existsSync(join(dir, '.aspec/preview/_report/report.md'))).toBe(true);
    } finally { rmDir(dir); }
  });

  it('TC-E65-10 migrate show prints an element as it is in the preview', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-9', 'show', [['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 }, in: ['CoreSymbol/read'] }]]);
    expect(await migrateShow(ws, 'CoreSymbol.description')).toEqual({ type: 'string', maxLength: 512 });
    expect(((await migrateShow(ws, 'CoreSymbol/summary')) as { allOf: { properties: Record<string, unknown> }[] }).allOf[1]!.properties.description).toBe(false);
    expect(((await migrateShow(ws, 'GET /api/v1/core/symbols')) as { summary: string }).summary).toBe('List core symbols');
    expect(await migrateShow(ws, 'model/CoreSymbol/CoreSymbol.yaml#properties/description/maxLength')).toBe(512);
  });

  it('TC-E65-11 migrate new: ticket from the branch, base from main (or main\'s pending migration), refused without a ticket', async () => {
    const ws = await entityWs();
    const r = migrateNew(ws, { title: 'Add a description to core symbols', branch: 'feature/LB-123-symbol-description' });
    expect(r.path).toBe(`${PENDING_DIR}/LB-123-add-a-description-to-core-symbols.yaml`);
    expect(r.migration).toMatchObject({ ticket: 'LB-123', base: '000001', changes: [] });
    expect(() => migrateNew(ws, { title: 'x', branch: 'feature/no-ticket' })).toThrow(/no ticket/);
    const x4 = migrateNew(await entityWs(), { title: 'x', ticket: 'LB-9', mainPending: ['LB-8-pending-on-main'] });
    expect(x4.migration.base).toBe('LB-8-pending-on-main');
    expect(serializeMigration(r.migration)).toContain('base: "000001"');
  });

  it('TC-E65-12 a state difference converts back to operations exactly (used by fix and revert; the authoring path has no diff)', async () => {
    let exact = 0, low = 0, total = 0;
    for (const u of units) {
      const ws = await entityWs();
      const base = await loadState(ws);
      const result = (await compile(base, u.changes.map(([id, op, args]) => ({ id, op, args }) as Change))).state;
      const d = await diffToChanges(base, result);
      if (d.exact) exact++;
      low += d.lowLevel;
      total += d.changes.length;
    }
    measure(E, 'diff_roundtrip_units', units.length);
    measure(E, 'diff_roundtrip_exact', exact);
    measure(E, 'diff_changes_low_level_share', Math.round(low / total * 1000) / 10);
    expect(exact).toBe(units.length);
    note(E, `KILL-CRITERION: not met. v0.3 has no diff on the authoring path (the preview is generated, never edited), so the preview workflow does not depend on round trips; where a diff is used (fix --write, revert fallbacks) state → operations → state was exact for ${exact}/${units.length} units, with ${Math.round(low / total * 100)} % of the reconstructed changes low-level (a diff guesses no intents: renames, moves and version copies come back as creates and deletes).`);
  });
});
