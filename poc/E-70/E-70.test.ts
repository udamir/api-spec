import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse as parseYamlText } from 'yaml';
import { generateTree } from '../../test/harness/treeGen.ts';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import {
  MemWorkspace, initMigrations, buildPreview, writePreview, renderMarkdown, renderHtml, renderJson, applyPending, loadState, treeDigest, endpointsOf,
} from '../../src/migrate/index.ts';
import { codegenDiff, javaDiff, previewMock } from '../../src/migrate/preview.ts';
import { measure, note, tempDir, rmDir, REPO_ROOT } from '../lib.ts';
import { entityWs, pendingOnHead } from '../E-63/fixture.ts';
import { USE_CASES } from '../E-64/usecases.ts';

const E = 'E-70';
type C = [string, string, Record<string, unknown>];
const UC31 = USE_CASES.find((u) => u.id === 'UC-31')!.migrations[0]!;
const RICH: C[] = [
  ...UC31,
  ['c6', 'loosenField', { entity: 'Lp', field: 'name', set: { maxLength: 128 } }],
  ['c7', 'tightenField', { entity: 'Schedule', field: 'timezone', set: { maxLength: 40 } }],
  ['c8', 'addRelation', { entity: 'Lp', field: 'scheduleId', to: 'Schedule' }],
  ['c9', 'excludeField', { view: 'Lp/read', field: 'scheduleId' }],
  ['c10', 'setExample', { entity: 'Schedule', record: 'fxWeek', path: '/name', value: 'FX week (UTC)' }],
];

function h4(): Record<string, string> {
  const root = join(REPO_ROOT, 'test/fixtures/cbridge-entity/entity');
  const files: Record<string, string> = {};
  for (const f of spawnSync('find', [root, '-type', 'f'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)) files[f.slice(root.length + 1)] = readFileSync(f, 'utf8');
  return files;
}

describe('E-70 migration preview report', () => {
  it('TC-E70-01 the result tree is written to .aspec/preview/ (or --out) and loads as a tree', async () => {
    const dir = tempDir('aspec-e70-');
    try {
      const ws = await entityWs();
      pendingOnHead(ws, 'LB-123', 'symbol description', RICH);
      const pv = await buildPreview(ws);
      const w = writePreview(dir, pv, { manifest: ws.read('aspec.yaml')! });
      expect(w.files).toBe(pv.result.state.files.size + 1);
      const files: Record<string, string> = {};
      for (const f of spawnSync('find', [w.dir, '-type', 'f', '-not', '-path', '*/_report/*', '-not', '-name', '.preview.json'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)) files[f.slice(w.dir.length + 1)] = readFileSync(f, 'utf8');
      const tree = await loadTree(new MemoryStore(files));
      expect(tree.findings).toEqual([]);
      const out = join(dir, 'custom');
      writePreview(dir, pv, { out, manifest: ws.read('aspec.yaml')! });
      expect(existsSync(join(out, 'api/paths/v2/core/symbols/getApiV2CoreSymbols.yaml'))).toBe(true);
    } finally { rmDir(dir); }
  });

  it('TC-E70-02 render and generator bundles of the result', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-123', 'symbol description', RICH);
    const pv = await buildPreview(ws);
    const render = parseYamlText(pv.bundles!.render) as { paths: Record<string, unknown> };
    const gen = parseYamlText(pv.bundles!.generator) as { components: { schemas: Record<string, unknown> } };
    expect(Object.keys(render.paths)).toContain('/api/v2/core/symbols');
    expect(Object.keys(gen.components.schemas).length).toBeGreaterThan(5);
    measure(E, 'render_bundle_bytes', pv.bundles!.render.length);
  });

  it('TC-E70-03 change report: per-endpoint classification, entity and view changes with reach, new versions and deprecations, examples, linked to change IDs', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-123', 'symbol description', RICH);
    const r = (await buildPreview(ws)).report;
    const ep = (k: string) => r.endpoints.find((e) => e.key === k)!;
    expect(ep('GET /api/v2/core/symbols')).toMatchObject({ status: 'added', supersedes: 'getApiV1CoreSymbols' });
    expect(ep('GET /api/v1/core/symbols')).toMatchObject({ status: 'changed', deprecated: true, supersededBy: 'getApiV2CoreSymbols' });
    expect(ep('GET /api/v1/core/symbols/{symbol_id}').causes).toEqual(expect.arrayContaining(['c1', 'c2']));
    expect(ep('GET /api/v1/lps').class).toBe('breaking'); // loosened response field
    expect(r.endpoints.every((e) => e.causes.length > 0 && e.class)).toBe(true);
    const lp = r.entities.find((e) => e.entity === 'Lp')!;
    expect(lp.fields.map((f) => [f.field, f.change])).toEqual([['name', 'loosened'], ['scheduleId', 'added']]);
    expect(lp.relations).toEqual([{ field: 'scheduleId', after: 'Schedule' }]);
    expect(lp.views.map((v) => [v.view, v.excluded!.added])).toEqual([['Lp/read', ['scheduleId']]]);
    expect(lp.causes).toEqual(['c6', 'c8', 'c9']);
    expect(lp.endpoints.length).toBeGreaterThanOrEqual(2);
    const sched = r.entities.find((e) => e.entity === 'Schedule')!;
    expect(sched.fields.map((f) => [f.field, f.change])).toEqual([['timezone', 'tightened']]);
    expect(sched.examples).toEqual([{ record: 'fxWeek', status: 'changed' }]);
    expect(r.changes.find((c) => c.id === 'c5')!.elements![0]).toMatchObject({ pointer: '/parameters/@[in=query,name=limit]/schema/maximum', before: 1000, after: 100 });
    expect(r.summary).toMatchObject({ changes: 10, lowLevel: 1 });
    measure(E, 'report_endpoints', r.endpoints.length);
    measure(E, 'report_entities', r.entities.length);
  });

  it('TC-E70-04 model diff with an ER diagram before and after', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-123', 'symbol description', RICH);
    const r = (await buildPreview(ws)).report;
    expect(r.er.before).toMatch(/^erDiagram/);
    expect(r.er.before).not.toContain('Lp }o--|| Schedule');
    expect(r.er.after).toContain('Lp }o--|| Schedule : scheduleId');
    expect(r.er.after).toContain('string description');
  });

  it('TC-E70-05 MR comment size: markdown report of typical migrations and of a large one, truncated at the comment limit', async () => {
    const sizes: Record<string, number> = {};
    for (const u of USE_CASES.filter((x) => !x.flow)) {
      const ws = await entityWs();
      pendingOnHead(ws, 'LB-1', u.id, u.migrations[0]!);
      sizes[u.id] = renderMarkdown((await buildPreview(ws, { bundles: false })).report).length;
    }
    const max = Math.max(...Object.values(sizes));
    measure(E, 'md_chars_per_use_case', sizes);
    measure(E, 'md_chars_max', max);
    expect(max).toBeLessThan(60_000);
    // a wide change on cBridge
    const ws = new MemWorkspace(h4());
    await initMigrations(ws, {});
    pendingOnHead(ws, 'LB-2', 'wide', [['c1', 'loosenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 128 } }], ['c2', 'setFieldDoc', { entity: 'Client', field: 'name', description: 'Client name' }]]);
    const pv = await buildPreview(ws);
    const md = renderMarkdown(pv.report);
    const small = renderMarkdown(pv.report, { maxChars: 2000 });
    expect(small.length).toBeLessThanOrEqual(2000);
    expect(small).toContain('truncated');
    measure(E, 'md_chars_cbridge_wide_change', md.length);
    measure(E, 'cbridge_wide_change_endpoints', pv.report.endpoints.length);
    note(E, `MR comment size: ${max} characters at most for the use-case migrations; a two-line change to CoreSymbol and Client on cBridge reaches ${pv.report.endpoints.length} endpoints and renders ${md.length} characters (GitLab notes allow about 1,000,000; the report truncates at a configurable limit and points to the artifact).`);
  });

  it('TC-E70-06 full preview time on cBridge (H4)', async () => {
    const ws = new MemWorkspace(h4());
    await initMigrations(ws, {});
    pendingOnHead(ws, 'LB-3', 'cbridge', [['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 }, in: ['CoreSymbol/read'] }], ['c2', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ setSummary: 'List symbols' }] }]]);
    const base = await loadState(ws);
    const t0 = performance.now();
    const pv = await buildPreview(ws, { base });
    const ms = performance.now() - t0;
    measure(E, 'preview_cbridge_ms', Math.round(ms));
    measure(E, 'preview_cbridge_timings', Object.fromEntries(Object.entries(pv.timings).map(([k, v]) => [k, Math.round(v)])));
    expect(pv.report.endpoints.length).toBeGreaterThan(0);
  }, 600_000);

  it('TC-E70-07 full preview time on the 5,000-operation tree (target under 60 s)', async () => {
    const ops = Number(process.env.E27_OPS ?? 5000);
    const ws = new MemWorkspace(Object.fromEntries(generateTree({ operations: ops, schemaFiles: Number(process.env.E27_SCHEMAS ?? 1500), seed: 70 })));
    await initMigrations(ws, {});
    const s = await loadState(ws);
    const eps = [...endpointsOf(s).values()].slice(0, 5);
    pendingOnHead(ws, 'LB-4', 'big', eps.map((e, i) => [`c${i + 1}`, 'changeEndpoint', { endpoint: e.key, ops: [{ setSummary: `Changed ${i}` }] }] as C));
    const t0 = performance.now();
    const pv = await buildPreview(ws, { base: s });
    const ms = performance.now() - t0;
    measure(E, 'preview_big_tree_ms', Math.round(ms));
    measure(E, 'preview_big_tree_timings', Object.fromEntries(Object.entries(pv.timings).map(([k, v]) => [k, Math.round(v)])));
    note(E, `Full preview (tree, render and generator bundles, classification, report) on the ${ops}-operation tree: ${Math.round(ms)} ms; target under 60 s ${ms < 60_000 ? 'met' : 'not met'}.`);
    expect(pv.report.endpoints.length).toBe(5);
  }, 900_000);

  it('TC-E70-08 report formats: markdown, JSON and HTML with per-endpoint and per-change anchors', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-123', 'symbol description', RICH);
    const r = (await buildPreview(ws)).report;
    const md = renderMarkdown(r);
    expect(md).toContain('### Breaking changes and new versions');
    expect(md).toContain('| `GET /api/v2/core/symbols` | added |');
    expect(JSON.parse(renderJson(r)).schema).toBe('aspec-migrate-preview/1');
    const html = renderHtml(r);
    expect(html).toContain('id="change-c5"');
    expect(html).toContain('href="#change-c1"');
  });

  it('TC-E70-09 the preview is what main gets: preview tree digest equals the applied tree (strict alignment)', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-123', 'symbol description', RICH);
    const pv = await buildPreview(ws, { bundles: false });
    await applyPending(ws, { check: false });
    expect(treeDigest(await loadState(ws))).toBe(pv.resultDigest);
  });

  it('TC-E70-10 optional generated TypeScript type diff of the result (--with-codegen)', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-123', 'symbol description', RICH);
    const pv = await buildPreview(ws, { bundles: false });
    const d = await codegenDiff(pv.base, pv.result.state, ws.read('aspec.yaml')!);
    expect(d.types).toBeGreaterThan(0);
    expect(d.added.length + d.changed.length).toBeGreaterThan(0);
    measure(E, 'codegen_types_added', d.added.length);
    measure(E, 'codegen_types_changed', d.changed.length);
  });

  it('TC-E70-11 mock server on the result (aspec mock --preview) and Java type diff', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-123', 'symbol description', RICH);
    const pv = await buildPreview(ws, { bundles: false });
    const manifest = ws.read('aspec.yaml')!;
    const mock = await previewMock(pv.result.state, manifest);
    const r = await mock.handle({ method: 'GET', path: '/api/v2/core/symbols', headers: { 'tenant-id': 't1' } });
    expect(r.status).toBe(200);
    expect(r.operationId).toBe('getApiV2CoreSymbols');
    const d = await javaDiff(pv.base, pv.result.state, manifest);
    expect(d.added.length + d.changed.length).toBeGreaterThan(0);
    measure(E, 'java_files_added', d.added.length);
    measure(E, 'java_files_changed', d.changed.length);
  });
});
