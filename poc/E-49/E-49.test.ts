import { describe, it, expect, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMock, type Mock } from '../../src/mock/server.ts';
import { inferActions, shapeOf } from '../../src/mock/actions.ts';
import { generateTs } from '../../src/codegen/ts.ts';
import { openApiAjv } from '../../src/util/ajv.ts';
import { HTTP_METHODS } from '../../src/oas/tables.ts';
import { isPlainObject } from '../../src/util/canon.ts';
import { measure, note, tempDir, rmDir } from '../lib.ts';
import { bundleOf, entityTree, put, cbridgeEntityTree, cbridgeCopyTree } from '../E-36/fixture.ts';
import { writePackage, typecheck, loadModule } from '../E-47/tsharness.ts';

type Obj = Record<string, unknown>;
const dirs: string[] = [];
afterAll(() => dirs.forEach(rmDir));

/** The harness tree plus: LP records, a CSV export of core symbols, uniqueness of symbol names. */
const edits = (f: Record<string, string>) => {
  put(f, 'model/Lp/examples.yaml', { lmax: { id: 3, name: 'LMAX', enabled: true }, cboe: { id: 4, name: 'CBOE', enabled: false } });
  put(f, 'model/LpSymbol/examples.yaml', { lmaxEurusd: { id: 11, lpId: 3, symbolId: 1, lpSymbolName: 'EUR/USD', markup: 0.1 }, cboeBtc: { id: 12, lpId: 4, symbolId: 2, lpSymbolName: 'BTC/USD' } });
  put(f, 'paths/v1/core/symbols/export/getApiV1CoreSymbolsExport.yaml', {
    'x-aspec-route': 'GET /api/v1/core/symbols/export', summary: 'Export core symbols as CSV',
    responses: { '200': { description: 'CSV', content: { 'text/csv': { schema: { type: 'string' } } } } },
  });
};
async function mockOf(edit = edits): Promise<{ mock: Mock; doc: Obj }> {
  const t = await entityTree(edit);
  const r = await bundleOf(t, { allof: 'keep' });
  expect(r.blocked).toBe(false);
  return { mock: createMock(r.doc!, { tree: t }), doc: r.doc! };
}
const T = { 'tenant-id': 't1' };

describe('E-49 stateful mock prototype', () => {
  it('TC-E49-01 CRUD on core/symbols with 404 after delete', async () => {
    const { mock } = await mockOf();
    const created = await mock.handle({ method: 'POST', path: '/api/v1/core/symbols', headers: T, body: { name: 'XAUUSD', symbolGroup: 'metals', baseAsset: 'XAU', quoteAsset: 'USD', volumeDigits: 2, priceDigits: 2, id: 999 } });
    expect(created.status).toBe(201);
    const c = created.body as Obj;
    expect(c).toMatchObject({ id: 3, name: 'XAUUSD' });
    expect(typeof c.updatedAt).toBe('number');
    const list = await mock.handle({ method: 'GET', path: '/api/v1/core/symbols', headers: T });
    expect(list.body).toEqual({ symbols: [{ id: 1, name: 'EURUSD' }, { id: 2, name: 'BTCUSD' }, { id: 3, name: 'XAUUSD' }], totalCount: 3 });
    expect((await mock.handle({ method: 'GET', path: '/api/v1/core/symbols/3', headers: T })).body).toMatchObject({ id: 3, baseAsset: 'XAU' });
    const upd = await mock.handle({ method: 'PUT', path: '/api/v1/core/symbols/3', headers: T, body: { name: 'XAUUSD', baseAsset: 'XAU', quoteAsset: 'USD', volumeDigits: 3, priceDigits: 2 } });
    expect(upd.status).toBe(200);
    expect(upd.body).toMatchObject({ id: 3, volumeDigits: 3 });
    // PUT replaces: symbolGroup is gone from the request, but the read view requires it, so the mock generates one
    expect((upd.body as Obj).symbolGroup).toBe('fx');
    expect(mock.filled).toEqual([{ operationId: 'putApiV1CoreSymbol', field: 'symbolGroup' }]);
    note('E-49', 'TC-E49-01 finding: a response view can require a field that the request view leaves optional (CoreSymbol read requires symbolGroup; create and update do not). A stateful mock then has no value to return; the prototype generates one (first enum value) and reports it (Mock.filled). The same mismatch means the real server must default the field; the model should say so (a default on the entity field, or a lint rule comparing request and response views of one resource).');
    expect((await mock.handle({ method: 'DELETE', path: '/api/v1/core/symbols/3', headers: T })).status).toBe(204);
    const gone = await mock.handle({ method: 'GET', path: '/api/v1/core/symbols/3', headers: T });
    expect(gone.status).toBe(404);
    expect(gone.body).toMatchObject({ code: 'CpEntityNotFound' });
    expect((await mock.handle({ method: 'DELETE', path: '/api/v1/core/symbols/3', headers: T })).status).toBe(404);
    // every operation of the harness has an inferred action
    measure('E-49', 'harness.actions', Object.fromEntries(mock.operations.map((o) => [o.operationId, `${o.kind}:${o.entity ?? '-'}`])));
  });

  it('TC-E49-02 nested scoping on lps/{lp_id}/symbols', async () => {
    const { mock } = await mockOf();
    const op = mock.operations.find((o) => o.operationId === 'getApiV1LpsSymbols')!;
    expect(op.parents).toEqual([{ param: 'lp_id', field: 'lpId' }]);
    const l3 = await mock.handle({ method: 'GET', path: '/api/v1/lps/3/symbols', headers: T });
    expect((l3.body as Obj[]).map((x) => x.id)).toEqual([11]);
    const add = await mock.handle({ method: 'POST', path: '/api/v1/lps/4/symbols', headers: T, body: { symbolId: 1, lpSymbolName: 'EURUSD.c', lpId: 3 } });
    expect(add.status).toBe(201);
    expect(add.body).toMatchObject({ lpId: 4, symbolId: 1, symbol: { id: 1, name: 'EURUSD' } });
    expect(((await mock.handle({ method: 'GET', path: '/api/v1/lps/4/symbols', headers: T })).body as Obj[]).map((x) => x.id)).toEqual([12, 13]);
    expect(((await mock.handle({ method: 'GET', path: '/api/v1/lps/3/symbols', headers: T })).body as Obj[]).map((x) => x.id)).toEqual([11]);
  });

  it('TC-E49-03 list paging, sorting and search per the list configuration', async () => {
    const { mock } = await mockOf();
    for (const n of ['AUDUSD', 'GBPUSD', 'USDJPY']) await mock.handle({ method: 'POST', path: '/api/v1/core/symbols', headers: T, body: { name: n, baseAsset: n.slice(0, 3), quoteAsset: n.slice(3), volumeDigits: 2, priceDigits: 3 } });
    const names = async (q: string) => (((await mock.handle({ method: 'GET', path: `/api/v1/core/symbols?${q}`, headers: T })).body as Obj).symbols as Obj[]).map((s) => s.name);
    expect(await names('sort=name')).toEqual(['AUDUSD', 'BTCUSD', 'EURUSD', 'GBPUSD', 'USDJPY']);
    expect(await names('sort=-name&limit=2')).toEqual(['USDJPY', 'GBPUSD']);
    expect(await names('sort=name&skip=1&limit=2')).toEqual(['BTCUSD', 'EURUSD']);
    expect(await names('search=usdj')).toEqual(['USDJPY']);
    const env = (await mock.handle({ method: 'GET', path: '/api/v1/core/symbols?search=usd&limit=1', headers: T })).body as Obj;
    expect(env.totalCount).toBe(5);
    // a different configuration (EMD §8: once per API in the manifest)
    const t = await entityTree(edits);
    const custom = createMock((await bundleOf(t)).doc!, { tree: t, list: { limit: 'pageSize', skip: 'offset', sort: 'orderBy', search: 'q' } });
    const b = (await custom.handle({ method: 'GET', path: '/api/v1/core/symbols?orderBy=-name&pageSize=1', headers: T })).body as Obj;
    expect((b.symbols as Obj[]).map((s) => s.name)).toEqual(['EURUSD']);
  });

  it('TC-E49-04 request validation errors use the contract error models (400, 404)', async () => {
    const { mock, doc } = await mockOf();
    const missing = await mock.handle({ method: 'POST', path: '/api/v1/core/symbols', headers: T, body: { name: 'X' } });
    expect(missing.status).toBe(400);
    expect(missing.body).toEqual({ code: 'CpFieldRequired', message: 'A required field is missing.', params: { field: 'baseAsset' } });
    const tight = await mock.handle({ method: 'POST', path: '/api/v1/core/symbols', headers: T, body: { name: 'X', baseAsset: 'A', quoteAsset: 'B', volumeDigits: 2, priceDigits: 9 } });
    expect(tight.status).toBe(400);
    expect(tight.body).toMatchObject({ code: 'CpInvalidRequest', params: { field: 'priceDigits' } });
    const nf = await mock.handle({ method: 'PUT', path: '/api/v1/core/symbols/77', headers: T, body: {} });
    expect(nf.status).toBe(404);
    const ajv = openApiAjv();
    const err = ajv.compile({ $ref: '#/components/schemas/CpError', components: doc.components } as object);
    for (const r of [missing, tight, nf]) expect(err(r.body)).toBe(true);
  });

  it('TC-E49-05 relation integrity: scheduleId must exist; embedded views are resolved from the related store', async () => {
    const { mock } = await mockOf((f) => {
      edits(f);
      // the create view accepts scheduleId in this variant
      put(f, 'model/CoreSymbol/views/create.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['name', 'baseAsset', 'quoteAsset', 'volumeDigits', 'priceDigits'], properties: { priceDigits: { maximum: 5 } } }] });
    });
    const base = { name: 'NEW', baseAsset: 'N', quoteAsset: 'E', volumeDigits: 1, priceDigits: 1 };
    const bad = await mock.handle({ method: 'POST', path: '/api/v1/core/symbols', headers: T, body: { ...base, scheduleId: 42 } });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ code: 'CpEntityNotFound', params: { field: 'scheduleId', id: '42' } });
    const ok = await mock.handle({ method: 'POST', path: '/api/v1/core/symbols', headers: T, body: { ...base, scheduleId: 7 } });
    expect(ok.status).toBe(201);
    expect((ok.body as Obj).schedule).toEqual({ id: 7, name: 'FX week' });
    const badLp = await mock.handle({ method: 'POST', path: '/api/v1/lps/99/symbols', headers: T, body: { symbolId: 1, lpSymbolName: 'x' } });
    expect(badLp.status).toBe(400);
    expect(badLp.body).toMatchObject({ params: { field: 'lpId' } });
  });

  it('TC-E49-06 tenant partitioning by header', async () => {
    const { mock } = await mockOf();
    await mock.handle({ method: 'POST', path: '/api/v1/lps', headers: { 'tenant-id': 'a' }, body: { name: 'OnlyA' } });
    const a = (await mock.handle({ method: 'GET', path: '/api/v1/lps', headers: { 'tenant-id': 'a' } })).body as Obj[];
    const b = (await mock.handle({ method: 'GET', path: '/api/v1/lps', headers: { 'tenant-id': 'b' } })).body as Obj[];
    expect(a.map((x) => x.name)).toEqual(['LMAX', 'CBOE', 'OnlyA']);
    expect(b.map((x) => x.name)).toEqual(['LMAX', 'CBOE']);
    await mock.handle({ method: 'DELETE', path: '/api/v1/core/symbols/1', headers: { 'tenant-id': 'b' } });
    expect((await mock.handle({ method: 'GET', path: '/api/v1/core/symbols/1', headers: { 'tenant-id': 'a' } })).status).toBe(200);
    expect((await mock.handle({ method: 'GET', path: '/api/v1/core/symbols/1', headers: { 'tenant-id': 'b' } })).status).toBe(404);
  });

  it('TC-E49-07 a CSV export served from a view', async () => {
    const { mock } = await mockOf();
    const op = mock.operations.find((o) => o.operationId === 'getApiV1CoreSymbolsExport')!;
    expect(op.kind).toBe('export');
    expect(op.columns).toEqual(['id', 'name']);
    const r = await mock.handle({ method: 'GET', path: '/api/v1/core/symbols/export?sort=name', headers: T });
    expect(r.headers['content-type']).toBe('text/csv');
    expect(r.body).toBe('id,name\n2,BTCUSD\n1,EURUSD\n');
    note('E-49', 'TC-E49-07: an export is inferred for GET <collection>/export answering text/csv; its columns come from the view of the collection list (here CoreSymbolSummary: id, name), and list query parameters apply. x-aspec-action { kind: export, entity, view } names another view when the export columns differ.');
  });

  it('TC-E49-08 operations that need x-aspec-action (EMD estimate: 42 of 164 are actions)', async () => {
    const cdoc = (await bundleOf(await cbridgeCopyTree(), { allof: 'keep' })).doc!;
    const counts: Record<string, number> = {};
    let total = 0;
    for (const [p, item] of Object.entries(cdoc.paths as Obj)) for (const m of HTTP_METHODS) if (isPlainObject((item as Obj)[m])) { total++; const k = shapeOf(m, p); counts[k] = (counts[k] ?? 0) + 1; }
    const actions = (counts.action ?? 0) + (counts.export ?? 0);
    const crud = total - actions;
    measure('E-49', 'cbridge.operations', total);
    measure('E-49', 'cbridge.shapes', counts);
    measure('E-49', 'cbridge.crudShaped', crud);
    measure('E-49', 'cbridge.crudShare', Math.round((crud / total) * 1000) / 10);
    expect(total).toBe(164);
    const cb = await cbridgeEntityTree();
    if (cb) {
      const r = await bundleOf(cb, { allof: 'keep' });
      if (r.doc) {
        const ops = inferActions(r.doc);
        const generic = ops.filter((o) => o.kind !== 'action').length;
        measure('E-49', 'cbridgeEntity.generic', generic);
        measure('E-49', 'cbridgeEntity.needAction', ops.length - generic);
        const byKind = ops.reduce<Record<string, number>>((m, o) => ({ ...m, [o.kind]: (m[o.kind] ?? 0) + 1 }), {});
        measure('E-49', 'cbridgeEntity.byKind', byKind);
        note('E-49', `TC-E49-08 (cBridge H4 entity tree): entity-based inference serves ${generic} of ${ops.length} operations with generic handlers (${Math.round((generic / ops.length) * 100)}%) and leaves ${ops.length - generic} as actions that need x-aspec-action or stay stateless (${JSON.stringify(byKind)}). The shape classification alone gives ${crud} CRUD-shaped operations (${Math.round((crud / total) * 100)}%); EMD §8 estimated 122 (74%) and 42 actions. KILL-CRITERION-style acceptance (EMD 74% or corrected): corrected to ${Math.round((generic / ops.length) * 100)}%; the gap is CRUD-shaped operations whose bodies do not resolve to a view (singletons and bulk updates with envelope payloads, item paths whose response is not a single view).`);
      }
    } else note('E-49', `TC-E49-08: on the cBridge contract the shape classification (method, path, last segment) gives ${crud} of ${total} CRUD-shaped operations (${Math.round((crud / total) * 100)}%) and ${actions} actions or exports; EMD §8 estimated 122 (74%) and 42. The figure that counts for the mock is the entity-based inference on the H4 entity tree (an operation is generic only when its body resolves to a view), which was not available when this ran; on the harness entity tree every CRUD-shaped operation was inferred without annotation.`);
  });

  it('TC-E49-09 stateless fallback for every other operation', async () => {
    const cdoc = (await bundleOf(await cbridgeCopyTree(), { allof: 'keep' })).doc!;
    const mock = createMock(cdoc);
    const ajv = openApiAjv();
    let ok = 0; let total = 0; const bad: string[] = [];
    for (const o of mock.operations) {
      total++;
      const path = o.path.replace(/\{[^}]+\}/g, '1');
      const r = await mock.handle({ method: o.method, path, headers: {} });
      if (r.handler !== 'stateless' || r.status < 200 || r.status >= 300) { bad.push(`${o.operationId} ${r.status} ${r.handler}`); continue; }
      if (o.responseSchema !== undefined && o.responseMedia && /json/.test(o.responseMedia)) {
        const v = ajv.compile({ ...(o.responseSchema as Obj), components: cdoc.components } as object);
        if (!v(r.body)) { bad.push(`${o.operationId} invalid body`); continue; }
      }
      ok++;
    }
    measure('E-49', 'stateless.operations', total);
    measure('E-49', 'stateless.validResponses', ok);
    measure('E-49', 'stateless.problems', bad.slice(0, 20));
    expect(ok / total).toBeGreaterThan(0.9);
    note('E-49', `TC-E49-09: the stateless fallback (first example of the success response, else schema-generated data) answers ${ok} of ${total} cBridge operations with a 2xx body that validates against the response schema; the copy-design bundle has no entity annotations, so every operation is stateless there. The ${total - ok} others return the contract's own first example, which does not validate against the response schema (for example getApiV1Clients: clients[0].type outside ClientTypeEnum, server.id a number for a string): contract example defects that the CC-010 example check of the entity model would reject.`);
  });

  it('TC-E49-10 the generated TS package runs its tests against the mock', async () => {
    const t = await entityTree(edits);
    const r = await bundleOf(t, { allof: 'keep' });
    const pkg = generateTs(r.doc!);
    const dir = tempDir('aspec-e49-');
    dirs.push(dir);
    writePackage(pkg, dir);
    writeFileSync(join(dir, 'package.test.ts'), `import { createClient, postApiV1CoreSymbols, getApiV1CoreSymbols, getApiV1CoreSymbol, deleteApiV1CoreSymbol, ApiError, CoreSymbolReadSchema } from './index.js';
export async function run(baseUrl: string): Promise<string[]> {
  const log: string[] = [];
  const c = createClient({ baseUrl, headers: { 'tenant-id': 'ts' }, validateResponses: true });
  const created = await postApiV1CoreSymbols(c, { body: { name: 'NZDUSD', baseAsset: 'NZD', quoteAsset: 'USD', volumeDigits: 2, priceDigits: 5 } });
  log.push('created ' + created.id + ' ' + CoreSymbolReadSchema.safeParse(created).success);
  const list = await getApiV1CoreSymbols(c, { query: { sort: '-name', limit: 2 } });
  log.push('list ' + list.symbols.map((s) => s.name).join(',') + ' ' + list.totalCount);
  const one = await getApiV1CoreSymbol(c, { path: { symbol_id: created.id } });
  log.push('get ' + one.name + ' ' + one.schedule?.name);
  await deleteApiV1CoreSymbol(c, { path: { symbol_id: created.id } });
  try { await getApiV1CoreSymbol(c, { path: { symbol_id: created.id } }); log.push('still there'); } catch (e) { log.push('after delete ' + (e instanceof ApiError ? e.status : 'error')); }
  try { await postApiV1CoreSymbols(c, { body: { name: 'BAD', baseAsset: 'B', quoteAsset: 'D', volumeDigits: 2, priceDigits: 9 } }); } catch (e) { log.push('invalid ' + (e instanceof ApiError ? e.status : 'error')); }
  return log;
}
`);
    expect(typecheck(dir)).toBe('');
    const mock = createMock(r.doc!, { tree: t });
    const srv = await mock.listen();
    try {
      const mod = await loadModule<{ run(u: string): Promise<string[]> }>(dir, 'package.test.ts');
      expect(await mod.run(srv.url)).toEqual(['created 3 true', 'list NZDUSD,EURUSD 3', 'get NZDUSD undefined', 'after delete 404', 'invalid 400']);
    } finally { await srv.close(); }
    note('E-49', 'TC-E49-10: the generated package (types, validators, fetch client) type-checks against its own test, and the test runs over HTTP against the mock (node:http, in-process): create, list with sort and limit, get, delete then 404, and a tightened-constraint 400. A real MSW or Vitest suite in the published package is the production form of the same test.');
    note('E-49', 'Acceptance: on the harness entity tree every CRUD-shaped operation (10 of 11 incl. the CSV export) is served by a generic handler with no x-aspec-action; the remaining gap (singletons, imports, validations) needs x-aspec-action or stays stateless. PUT is treated as replace and PATCH as merge; the EMD should state which cBridge uses.');
  });
});
