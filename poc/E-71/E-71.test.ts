import { describe, it, expect } from 'vitest';
import { canonicalJson, codePointCompare } from '../../src/util/canon.ts';
import { cloneState, type TreeState } from '../../src/change/state.ts';
import {
  applyPending, migrateRevert, migrateBaseline, archiveApplied, verify, renderChangelog, changelogItems, elementHistory, readChangelog, loadState, stripDerived, OPS,
  readPending, appliedRefs, lastSeq, type Workspace,
} from '../../src/migrate/index.ts';
import { measure, note } from '../lib.ts';
import { entityWs, pendingOnHead } from '../E-63/fixture.ts';
import { genMigration, prng } from '../E-66/gen.ts';

const E = 'E-71';
type C = [string, string, Record<string, unknown>];

function content(s: TreeState): string {
  return canonicalJson([...s.files].sort((a, b) => codePointCompare(a[0], b[0])).map(([k, v]) => [k, stripDerived(v.value)]));
}

async function apply(ws: Workspace, ticket: string, title: string, changes: C[]): Promise<string> {
  pendingOnHead(ws, ticket, title, changes);
  const r = await applyPending(ws, { check: false });
  expect(r.stopped, `${title}: ${JSON.stringify(r.stopped?.findings.map((f) => f.actual))}`).toBeUndefined();
  return r.applied[0]!.seq;
}

/** One sample per catalogue operation (with the setup it needs). */
const SAMPLES: { op: string; setup?: C[]; change: C }[] = [
  { op: 'createEntity', change: ['c1', 'createEntity', { entity: 'Venue', schema: { type: 'object', properties: { id: { type: 'integer' } } }, views: { read: { required: ['id'] } }, examples: { a: { id: 1 } } }] },
  { op: 'renameEntity', change: ['c1', 'renameEntity', { from: 'CoreSymbol', to: 'Symbol' }] },
  { op: 'deleteEntity', setup: [['c1', 'createEntity', { entity: 'Scratch', schema: { type: 'object', properties: { id: { type: 'integer' } } }, views: { read: {} } }]], change: ['c1', 'deleteEntity', { entity: 'Scratch' }] },
  { op: 'forkEntity', change: ['c1', 'forkEntity', { entity: 'Lp', to: 'v2' }] },
  { op: 'setEntityMeta', change: ['c1', 'setEntityMeta', { entity: 'Lp', title: 'LP', description: 'A liquidity provider', unique: ['name'] }] },
  { op: 'addField', change: ['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' }, in: ['CoreSymbol/read'] }] },
  { op: 'removeField', change: ['c1', 'removeField', { entity: 'CoreSymbol', field: 'scheduleId', force: true }] },
  { op: 'renameField', change: ['c1', 'renameField', { entity: 'CoreSymbol', from: 'baseAsset', to: 'base' }] },
  { op: 'changeField', change: ['c1', 'changeField', { entity: 'Lp', field: 'name', schema: { type: 'string', maxLength: 10 } }] },
  { op: 'loosenField', change: ['c1', 'loosenField', { entity: 'Lp', field: 'name', set: { maxLength: 100, minLength: null } }] },
  { op: 'tightenField', change: ['c1', 'tightenField', { entity: 'Lp', field: 'name', set: { maxLength: 10, pattern: '^[A-Z]' } }] },
  { op: 'deprecateField', change: ['c1', 'deprecateField', { entity: 'Lp', field: 'enabled' }] },
  { op: 'setFieldDoc', change: ['c1', 'setFieldDoc', { entity: 'Lp', field: 'enabled', description: 'Active' }] },
  { op: 'addRelation', change: ['c1', 'addRelation', { entity: 'Lp', field: 'scheduleId', to: 'Schedule' }] },
  { op: 'removeRelation', change: ['c1', 'removeRelation', { entity: 'CoreSymbol', field: 'scheduleId' }] },
  { op: 'createView', change: ['c1', 'createView', { view: 'Lp/summary', required: ['id'], exclude: ['enabled'] }] },
  { op: 'deleteView', change: ['c1', 'deleteView', { view: 'Schedule/read' }] },
  { op: 'renameView', change: ['c1', 'renameView', { view: 'Schedule/summary', to: 'brief' }] },
  { op: 'exposeField', change: ['c1', 'exposeField', { view: 'CoreSymbol/summary', field: 'baseAsset' }] },
  { op: 'excludeField', change: ['c1', 'excludeField', { view: 'CoreSymbol/read', field: 'baseAsset' }] },
  { op: 'requireField', change: ['c1', 'requireField', { view: 'Lp/create', field: 'enabled' }] },
  { op: 'unrequireField', change: ['c1', 'unrequireField', { view: 'Lp/read', field: 'enabled' }] },
  { op: 'tightenInView', change: ['c1', 'tightenInView', { view: 'CoreSymbol/create', field: 'name', set: { maxLength: 20 } }] },
  { op: 'inlineView', change: ['c1', 'inlineView', { view: 'CoreSymbol/create' }] },
  { op: 'extractView', setup: [['c1', 'inlineView', { view: 'CoreSymbol/create' }]], change: ['c1', 'extractView', { from: 'POST /api/v1/core/symbols', at: '/requestBody/content/application~1json/schema', view: 'CoreSymbol/create' }] },
  { op: 'embedView', change: ['c1', 'embedView', { view: 'LpSymbol/read', property: 'lp', target: 'Lp/read' }] },
  { op: 'createEndpoint', change: ['c1', 'createEndpoint', { route: 'GET /api/v1/venues', operationId: 'getApiV1Venues', operation: { summary: 'Venues', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $schema: 'VenueList' } } } } } }, schemas: { VenueList: { type: 'array', items: { type: 'string' } } } }] },
  { op: 'changeEndpoint', change: ['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ setSummary: 'All symbols' }, { setDescription: 'Paged' }, { addParameter: { name: 'group', in: 'query', schema: { type: 'string' } } }, { removeParameter: { in: 'query', name: 'sort' } }, { changeParameter: { in: 'query', name: 'limit', set: { schema: { maximum: 100 } } } }, { setResponseDoc: { status: '400', description: 'Invalid' } }, { addResponse: { status: '401', response: { description: 'Unauthorized' } } }] }] },
  { op: 'deprecateEndpoint', change: ['c1', 'deprecateEndpoint', { endpoint: 'GET /api/v1/lps' }] },
  { op: 'versionEndpoint', change: ['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols' }] },
  { op: 'removeEndpoint', change: ['c1', 'removeEndpoint', { endpoint: 'GET /api/v1/core/symbols', force: true }] },
  { op: 'moveEndpoint', change: ['c1', 'moveEndpoint', { endpoint: 'GET /api/v1/core/symbols', to: 'GET /api/v1/symbols', operationId: 'getApiV1Symbols' }] },
  { op: 'createSchema', change: ['c1', 'createSchema', { endpoint: 'GET /api/v1/lps', name: 'LpPage', value: { type: 'object', properties: { total: { type: 'integer' } } } }] },
  { op: 'changeSchema', change: ['c1', 'changeSchema', { schema: 'CoreSymbolList', value: { type: 'object', required: ['symbols'], properties: { symbols: { type: 'array', items: { $view: 'CoreSymbol/summary' } } } } }] },
  { op: 'deleteSchema', setup: [['c1', 'createSchema', { endpoint: 'GET /api/v1/lps', name: 'LpPage', value: { type: 'object' } }]], change: ['c1', 'deleteSchema', { schema: 'LpPage' }] },
  { op: 'addEnumValue', change: ['c1', 'addEnumValue', { enum: 'SymbolGroupKind', value: 'indices' }] },
  { op: 'removeEnumValue', change: ['c1', 'removeEnumValue', { enum: 'SymbolGroupKind', value: 'metals' }] },
  { op: 'changeType', setup: [['c1', 'jsonPatch', { file: 'shared/types/Money.yaml', ops: [{ op: 'add', path: '', value: { type: 'number' } }] }]], change: ['c1', 'changeType', { type: 'Money', schema: { type: 'string', pattern: '^[0-9.]+$' } }] },
  { op: 'changeErrorModel', change: ['c1', 'changeErrorModel', { error: 'CpError', schema: { type: 'object', required: ['code'], properties: { code: { type: 'string' } } } }] },
  { op: 'addSecurityScheme', change: ['c1', 'addSecurityScheme', { name: 'bearer', scheme: { type: 'http', scheme: 'bearer' } }] },
  { op: 'removeSecurityScheme', setup: [['c1', 'addSecurityScheme', { name: 'bearer', scheme: { type: 'http', scheme: 'bearer' } }]], change: ['c1', 'removeSecurityScheme', { name: 'bearer' }] },
  { op: 'setExample', change: ['c1', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/name', value: 'EUR/USD' }] },
  { op: 'removeExample', change: ['c1', 'removeExample', { entity: 'CoreSymbol', record: 'btcusd' }] },
  { op: 'setExampleOverride', change: ['c1', 'setExampleOverride', { endpoint: 'GET /api/v1/core/symbols', path: '/limit', value: { value: 10 } }] },
  { op: 'setInfo', change: ['c1', 'setInfo', { info: { description: 'Control plane', version: '1.1.0' } }] },
  { op: 'setServers', change: ['c1', 'setServers', { servers: [{ url: 'https://eu.cp.example.com' }] }] },
  { op: 'setTags', change: ['c1', 'setTags', { tags: [{ name: 'symbols', description: 'Symbols' }] }] },
  { op: 'setRootExtension', change: ['c1', 'setRootExtension', { key: 'x-logo', value: { url: 'logo.png' } }] },
  { op: 'jsonPatch', change: ['c1', 'jsonPatch', { file: 'model/Lp/Lp.yaml', ops: [{ op: 'test', path: '/properties/enabled', value: { type: 'boolean' } }, { op: 'remove', path: '/properties/enabled' }, { op: 'add', path: '/x-note', value: 'n' }] }] },
  { op: 'mergePatch', change: ['c1', 'mergePatch', { file: 'paths/v1/lps/getApiV1Lps.yaml', patch: { summary: 'LPs', tags: ['lps', 'admin'] } }] },
  { op: 'overlay', change: ['c1', 'overlay', { actions: [{ target: '$.components.schemas.Lp.properties.name', update: { description: 'Name' } }, { target: '$.components.schemas.Lp.properties.enabled', remove: true }] }] },
];

describe('E-71 changelog, revert and baselines', () => {
  it('TC-E71-01 changelog and release notes from 200 migrations', async () => {
    const N = Number(process.env.E71_MIGRATIONS ?? 200);
    const ws = await entityWs();
    const r = prng(71);
    const g = { k: 0 };
    let s = await loadState(ws);
    const order: string[] = [];
    for (let i = 0; i < N; i++) {
      const at = (f: number) => i === Math.floor(N * f);
      const special: C[] | undefined = at(0.25) ? [['c1', 'versionEndpoint', { endpoint: 'GET /api/v1/core/symbols' }]] : at(0.6) ? [['c1', 'removeEndpoint', { endpoint: 'GET /api/v1/core/symbols' }]] : at(0.4) ? [['c1', 'deprecateEndpoint', { endpoint: 'GET /api/v1/lps' }]] : at(0.45) ? [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'Docs only' }]] : undefined;
      const m = special ? { changes: special.map(([id, op, args]) => ({ id, op, args })) } : await genMigration(s, r, g, 2, ['doc', 'tighten', 'loosen', 'addField', 'enum', 'summary', 'param']);
      const { path } = pendingOnHead(ws, `LB-${2000 + (i % 37)}`, `change ${String(i).padStart(3, '0')}`, m.changes.map((c) => [c.id, c.op, c.args]) as C[]);
      order.push(path);
      // keep the generator's view of the tree current
      const ws2 = (await import('../../src/migrate/index.ts'));
      s = (await ws2.compile(s, m.changes)).state;
      void ws2;
      if (i % 25 === 24 || i === N - 1) { const rep = await applyPending(ws, { check: false, order: order.splice(0) }); expect(rep.stopped).toBeUndefined(); }
    }
    expect(readChangelog(ws).entries.length).toBe(N + 1);
    const t0 = performance.now();
    const md = renderChangelog(ws);
    const ms = performance.now() - t0;
    const json = JSON.parse(renderChangelog(ws, { format: 'json' })) as { items: unknown[] };
    expect(json.items.length).toBe(N);
    const iBreak = md.indexOf('## New major versions'), iDep = md.indexOf('## Deprecations'), iRem = md.indexOf('## Removals'), iTicket = md.indexOf('## By ticket');
    expect(iBreak).toBeGreaterThan(0);
    expect(iBreak < iDep && iDep < iRem && iRem < iTicket).toBe(true);
    expect(md).toContain('GET /api/v2/core/symbols (new version of GET /api/v1/core/symbols)');
    expect(md).toContain('## By endpoint');
    expect(md).toContain('## By entity');
    expect(changelogItems(ws).find((i) => Number(i.seq) === Math.floor(N * 0.45) + 2)!.documentationOnly).toBe(true);
    measure(E, 'changelog_migrations', N);
    measure(E, 'changelog_md_chars', md.length);
    measure(E, 'changelog_render_ms', Math.round(ms));
  }, 1_800_000);

  it('TC-E71-02 release notes between two release tags', async () => {
    const ws = await entityWs();
    for (let i = 0; i < 6; i++) await apply(ws, `LB-${30 + i}`, `release item ${i}`, [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: `Doc ${i}` }]]);
    const tags = { 'v1.0': '000003', 'v1.1': '000006' };
    const notes = JSON.parse(renderChangelog(ws, { from: 'v1.0', to: 'v1.1', tags, format: 'json' })) as { items: { seq: string }[] };
    expect(notes.items.map((i) => i.seq)).toEqual(['000004', '000005', '000006']);
    expect(renderChangelog(ws, { from: 'v1.0', to: 'v1.1', tags })).toMatch(/^# Changelog v1\.0 → v1\.1/);
  });

  it('TC-E71-03 revert of every operation kind is exact (semantic inverse where it is exact, primitives otherwise)', async () => {
    const results: Record<string, 'semantic' | 'low-level' | 'inexact'> = {};
    for (const smp of SAMPLES) {
      const ws = await entityWs();
      if (smp.setup) await apply(ws, 'LB-1', `setup ${smp.op}`, smp.setup);
      const before = content(await loadState(ws));
      const seq = await apply(ws, 'LB-2', `do ${smp.op}`, [smp.change]);
      const rv = await migrateRevert(ws, seq, { ticket: 'LB-3' }).catch((e: Error) => { throw new Error(`${smp.op}: ${e.message}`); });
      expect(rv.conflicts).toBe(0);
      const rep = await applyPending(ws, { check: false });
      expect(rep.stopped, smp.op).toBeUndefined();
      const after = content(await loadState(ws));
      results[smp.op] = after !== before ? 'inexact' : rv.inverse.semantic ? 'semantic' : 'low-level';
    }
    const semantic = Object.entries(results).filter(([, v]) => v === 'semantic').map(([k]) => k);
    const low = Object.entries(results).filter(([, v]) => v === 'low-level').map(([k]) => k);
    const inexact = Object.entries(results).filter(([, v]) => v === 'inexact').map(([k]) => k);
    measure(E, 'revert_operation_kinds', SAMPLES.length);
    measure(E, 'revert_semantic_inverse', semantic.length);
    measure(E, 'revert_low_level_inverse', low);
    measure(E, 'revert_inexact', inexact);
    const covered = new Set(SAMPLES.map((x) => x.op));
    expect([...OPS.keys()].filter((k) => !covered.has(k))).toEqual([]);
    expect(inexact).toEqual([]);
    note(E, `Revert is exact for all ${SAMPLES.length} operation kinds; ${semantic.length} by their semantic inverse, ${low.length} by the recorded primitives as JSON Patch with test (${low.join(', ')}).`);
  }, 900_000);

  it('TC-E71-04 revert is rebased onto a main that moved; a later change to the same element is a conflict (P9)', async () => {
    const ws = await entityWs();
    const seq = await apply(ws, 'LB-1', 'description', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'One' }]]);
    await apply(ws, 'LB-2', 'unrelated', [['c1', 'addEnumValue', { enum: 'SymbolGroupKind', value: 'indices' }]]);
    const clean = await migrateRevert(ws, seq, { ticket: 'LB-3', write: false });
    expect(clean.conflicts).toBe(0);
    expect(clean.migration.base).toBe(lastSeq(ws));
    await apply(ws, 'LB-4', 'later edit', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'Two' }]]);
    const conflicted = await migrateRevert(ws, seq, { ticket: 'LB-5' });
    expect(conflicted.conflicts).toBe(1);
    // the revert removes the description main changed meanwhile: deleted on one side, changed on the other
    expect(['K1', 'K2']).toContain(readPending(ws)!.migration.changes[0]!.conflict!.kind);
  });

  it('TC-E71-05 a baseline at a release; verify --full replays only from the latest baseline', async () => {
    const ws = await entityWs({ embed: true });
    for (let i = 0; i < 10; i++) await apply(ws, `LB-${40 + i}`, `pre ${i}`, [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: `Pre ${i}` }]]);
    const full1 = await verify(ws, { mode: 'full' });
    expect(full1.ok).toBe(true);
    expect(full1.checked.length).toBe(10);
    const b = await migrateBaseline(ws, { tag: 'v1.0', embed: true });
    for (let i = 0; i < 3; i++) await apply(ws, `LB-${60 + i}`, `post ${i}`, [['c1', 'setFieldDoc', { entity: 'Lp', field: 'enabled', description: `Post ${i}` }]]);
    const full2 = await verify(ws, { mode: 'full' });
    expect(full2.ok).toBe(true);
    expect(full2.checked).toEqual(['000013', '000014', '000015']);
    expect(b.seq).toBe('000012');
    measure(E, 'verify_full_after_baseline_checked', full2.checked.length);
  });

  it('TC-E71-06 archive: old applied migrations move to migrations/archive/; verify and history still work', async () => {
    const ws = await entityWs({ embed: true });
    for (let i = 0; i < 5; i++) await apply(ws, `LB-${70 + i}`, `old ${i}`, [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: `Old ${i}` }]]);
    await migrateBaseline(ws, { tag: 'v2.0', embed: true });
    await apply(ws, 'LB-80', 'new', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'New' }]]);
    const moved = archiveApplied(ws, '000007');
    expect(moved.length).toBe(6);
    expect(appliedRefs(ws).length).toBe(8);
    expect((await verify(ws, { mode: 'full' })).ok).toBe(true);
    expect((await verify(ws, { mode: 'last' })).ok).toBe(true);
    expect(elementHistory(ws, 'model/Lp/Lp.yaml').length).toBe(6);
  });

  it('TC-E71-07 a baseline is refused while migrations are pending (X9)', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-1', 'pending', [['c1', 'setFieldDoc', { entity: 'Lp', field: 'name', description: 'x' }]]);
    await expect(migrateBaseline(ws, {})).rejects.toThrow(/pending/);
  });

  it('TC-E71-08 element history (aspec blame): the migrations, tickets and changes behind an element', async () => {
    const ws = await entityWs();
    await apply(ws, 'LB-101', 'name length', [['c1', 'loosenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 128 } }]]);
    await apply(ws, 'LB-102', 'other', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'baseAsset', description: 'Base' }]]);
    await apply(ws, 'LB-103', 'name doc', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Name' }]]);
    expect(elementHistory(ws, 'model/CoreSymbol/CoreSymbol.yaml', 'properties/name').map((h) => h.ticket)).toEqual(['LB-101', 'LB-103']);
    expect(elementHistory(ws, 'model/CoreSymbol/CoreSymbol.yaml').map((h) => h.ticket)).toEqual(['LB-101', 'LB-102', 'LB-103']);
  });

  it('TC-E71-10 the model at any point in history (migrate preview --at <seq>)', async () => {
    const ws = await entityWs();
    await apply(ws, 'LB-1', 'one', [['c1', 'addField', { entity: 'Lp', field: 'region', schema: { type: 'string' } }]]);
    await apply(ws, 'LB-2', 'two', [['c1', 'renameField', { entity: 'Lp', from: 'region', to: 'area' }]]);
    const { baseState } = await import('../../src/migrate/index.ts');
    const at2 = await baseState(ws, '000002');
    const at1 = await baseState(ws, '000001');
    const props = (s: TreeState) => Object.keys((s.files.get('model/Lp/Lp.yaml')!.value as { properties: object }).properties);
    expect(props(at1.state!)).not.toContain('region');
    expect(props(at2.state!)).toContain('region');
    expect(props(await loadState(ws))).toContain('area');
  });

  it('TC-E71-09 follow-up fix for the same ticket in a second MR (X3): changelog groups by ticket, stamps record both', async () => {
    const ws = await entityWs();
    await apply(ws, 'LB-123', 'symbol description', [['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' } }], ['c2', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/description', value: 'Euro' }]]);
    await apply(ws, 'LB-123', 'fix example', [['c1', 'setExample', { entity: 'CoreSymbol', record: 'eurusd', path: '/description', value: 'Euro vs US dollar' }]]);
    const md = renderChangelog(ws);
    expect(md).toMatch(/### LB-123\n\n- 000002 symbol description[^\n]*\n- 000003 fix example/);
    const v = (await loadState(ws)).files.get('model/CoreSymbol/CoreSymbol.yaml')!.value as { 'x-aspec-rev': { changes: Record<string, string> } };
    expect(v['x-aspec-rev'].changes).toEqual({ 1: '000002 LB-123', 2: '000003 LB-123' });
    void cloneState;
  });
});
