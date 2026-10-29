import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { bundleOf, entityTree, put, cbridgeContractText, cbridgeEntityTree } from '../E-36/fixture.ts';
import { checkModelRecords, projectExamples, loadModelRecords, mediaSites } from '../../src/entity/examples.ts';
import { normalizeViews } from '../../src/entity/normalize.ts';
import { assembleAndInline } from '../../src/bundle/bundle.ts';
import { canonicalJson, isPlainObject } from '../../src/util/canon.ts';
import { createMock } from '../../src/mock/server.ts';
import { measure, note } from '../lib.ts';

type Obj = Record<string, unknown>;
const op = (doc: Obj | undefined, path: string, method: string) => ((doc!.paths as Obj)[path] as Obj)[method] as Obj;
const media = (o: Obj, where: 'request' | string) => (where === 'request' ? ((o.requestBody as Obj).content as Obj)['application/json'] : (((o.responses as Obj)[where] as Obj).content as Obj)['application/json']) as Obj;
const exampleValues = (m: Obj) => Object.fromEntries(Object.entries((m.examples as Obj) ?? {}).map(([k, e]) => [k, (e as Obj).value]));

/** LP and LP-symbol records so nested embedding (`symbol` → CoreSymbol summary via symbolId) is exercised. */
const withLpRecords = (f: Record<string, string>) => {
  put(f, 'model/Lp/examples.yaml', { lmax: { id: 3, name: 'LMAX', enabled: true } });
  put(f, 'model/LpSymbol/examples.yaml', { lmaxEurusd: { id: 11, lpId: 3, symbolId: 1, lpSymbolName: 'EUR/USD', markup: 0.1 } });
};

describe('E-61 examples in the model', () => {
  it('TC-E61-01 records are projected through each view: excluded and position-filtered fields dropped, embedded views filled by relation ID', async () => {
    const r = await bundleOf(await entityTree(withLpRecords), { allof: 'merge' });
    expect(r.blocked).toBe(false);
    const post = op(r.doc, '/api/v1/core/symbols', 'post');
    const req = exampleValues(media(post, 'request'));
    expect(Object.keys(req).sort()).toEqual(['btcusd', 'eurusd']);
    expect(req.eurusd).toEqual({ name: 'EURUSD', symbolGroup: 'fx', baseAsset: 'EUR', quoteAsset: 'USD', volumeDigits: 2, priceDigits: 5 });
    const res = exampleValues(media(post, '201'));
    expect(res.eurusd).toMatchObject({ id: 1, updatedAt: 1759276800, scheduleId: 7, schedule: { id: 7, name: 'FX week' } });
    expect((res.eurusd as Obj).schedule).toEqual({ id: 7, name: 'FX week' });
    const lps = exampleValues(media(op(r.doc, '/api/v1/lps/{lp_id}/symbols', 'get'), '200'));
    expect(lps.all).toEqual([{ id: 11, lpId: 3, symbolId: 1, lpSymbolName: 'EUR/USD', markup: 0.1, symbol: { id: 1, name: 'EURUSD' } }]);
    const lpCreate = exampleValues(media(op(r.doc, '/api/v1/lps/{lp_id}/symbols', 'post'), 'request'));
    expect(lpCreate.lmaxEurusd).toEqual({ symbolId: 1, lpSymbolName: 'EUR/USD', markup: 0.1 });
    // the projected examples point back to the records file
    expect(r.origins.lookup('/paths/~1api~1v1~1core~1symbols/post/requestBody/content/application~1json/examples/eurusd')).toMatchObject({ file: 'api/model/CoreSymbol/examples.yaml', pointer: '/eurusd' });
    const sites = mediaSites(r.doc!);
    measure('E-61', 'harness.mediaTypes', sites.length);
    measure('E-61', 'harness.mediaTypesWithProjectedExamples', sites.filter((s) => s.media.examples !== undefined).length);
  });

  it('TC-E61-02 list envelopes are built from projected records', async () => {
    const r = await bundleOf(await entityTree());
    const list = exampleValues(media(op(r.doc, '/api/v1/core/symbols', 'get'), '200'));
    expect(list.all).toEqual({ symbols: [{ id: 1, name: 'EURUSD' }, { id: 2, name: 'BTCUSD' }], totalCount: 2 });
    const sched = exampleValues(media(op(r.doc, '/api/v1/schedules', 'get'), '200'));
    expect(sched.all).toEqual([{ id: 7, name: 'FX week' }]);
    note('E-61', 'TC-E61-02: an envelope is recognised as a non-entity object with exactly one array property whose items are a view; integer properties get the record count, any other required property makes the envelope un-synthesizable (no example, the operation needs a local one). Paging envelopes with several arrays need an explicit hint (x-aspec-action.items of EMD §8 is the natural place).');
  });

  it('TC-E61-03 a view tightening violated by a record gives CC-010 naming the view and the record; fixed by selecting another record or a local override', async () => {
    const bad = (f: Record<string, string>) => put(f, 'model/CoreSymbol/examples.yaml', {
      eurusd: { id: 1, name: 'EURUSD', symbolGroup: 'fx', baseAsset: 'EUR', quoteAsset: 'USD', volumeDigits: 2, priceDigits: 5, scheduleId: 7, updatedAt: 1759276800 },
      shib: { id: 3, name: 'SHIBUSD', symbolGroup: 'crypto', baseAsset: 'SHIB', quoteAsset: 'USD', volumeDigits: 0, priceDigits: 8, scheduleId: 7, updatedAt: 1759276800 },
    });
    const t = await entityTree(bad);
    // check-level call (as CC-010 in check runs it): errors naming the view and the record
    const st = await assembleAndInline(t);
    const n = normalizeViews(t, st.doc, st.origins);
    const p = projectExamples(t, n.doc, n.origins, n.components);
    const cc = p.findings.filter((f) => f.rule === 'CC-010');
    expect(cc.map((f) => [(f.actual as Obj).view, (f.actual as Obj).record, f.level])).toEqual([['CoreSymbolCreate', 'shib', 'E'], ['CoreSymbolUpdate', 'shib', 'E']]);
    expect(cc[0]!.location.file).toBe('api/model/CoreSymbol/examples.yaml');
    // bundle: the invalid projection is left out (warning), the valid one stays
    const r = await bundleOf(t);
    expect(r.blocked).toBe(false);
    expect(Object.keys(exampleValues(media(op(r.doc, '/api/v1/core/symbols', 'post'), 'request')))).toEqual(['eurusd']);
    // fix 1: the operation selects another record
    const sel = await bundleOf(await entityTree((f) => {
      bad(f);
      put(f, 'paths/v1/core/symbols/postApiV1CoreSymbols.yaml', {
        'x-aspec-route': 'POST /api/v1/core/symbols', summary: 'Create',
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '../../../../model/CoreSymbol/views/create.yaml' }, 'x-aspec-records': ['eurusd'] } } },
        responses: { '201': { description: 'Created', content: { 'application/json': { schema: { $ref: '../../../../model/CoreSymbol/views/read.yaml' } } } } },
      });
    }));
    expect(sel.findings.filter((f) => f.rule === 'CC-010' && JSON.stringify(f.actual).includes('postApiV1CoreSymbols'))).toEqual([]);
    expect(JSON.stringify(sel.doc)).not.toContain('x-aspec-records');
    // fix 2: a local override in _examples/
    const local = await bundleOf(await entityTree((f) => {
      bad(f);
      put(f, 'paths/v1/core/symbols/_examples/request.application-json.shib.yaml', { summary: 'SHIB with 5 digits', value: { name: 'SHIBUSD', baseAsset: 'SHIB', quoteAsset: 'USD', volumeDigits: 0, priceDigits: 5 } });
      put(f, 'paths/v1/core/symbols/postApiV1CoreSymbols.yaml', {
        'x-aspec-route': 'POST /api/v1/core/symbols', summary: 'Create',
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '../../../../model/CoreSymbol/views/create.yaml' }, examples: { shib: { $ref: './_examples/request.application-json.shib.yaml' } } } } },
        responses: { '201': { description: 'Created', content: { 'application/json': { schema: { $ref: '../../../../model/CoreSymbol/views/read.yaml' } } } } },
      });
    }));
    expect(local.findings.filter((f) => f.rule === 'CC-010' && JSON.stringify(f.actual).includes('postApiV1CoreSymbols'))).toEqual([]);
    expect(exampleValues(media(op(local.doc, '/api/v1/core/symbols', 'post'), 'request'))).toEqual({ shib: { name: 'SHIBUSD', baseAsset: 'SHIB', quoteAsset: 'USD', volumeDigits: 0, priceDigits: 5 } });
    note('E-61', 'TC-E61-03: record selection is a media-type extension x-aspec-records: [names] in the operation file (removed by bundle); a local example (Example Object in _examples/) on the media type wins over projection and is validated like a projected one. The EMD §13.8 should name the selection mechanism; CC-010 messages carry the operation, the view component and the record.');
  });

  it('TC-E61-04 a field added by the branch and missing from every record gives CC-010', async () => {
    const base = await entityTree();
    const branch = await entityTree((f) => {
      put(f, 'model/CoreSymbol/CoreSymbol.yaml', { 'x-aspec-entity': { name: 'CoreSymbol' }, title: 'Core symbol', type: 'object', properties: { id: { type: 'integer', minimum: 1, readOnly: true }, name: { type: 'string' }, symbolGroup: { $ref: '../../shared/enums/SymbolGroupKind.yaml' }, baseAsset: { type: 'string' }, quoteAsset: { type: 'string' }, volumeDigits: { type: 'integer' }, priceDigits: { type: 'integer' }, scheduleId: { type: 'integer', 'x-aspec-relation': 'Schedule' }, updatedAt: { type: 'integer', readOnly: true }, description: { type: 'string' } } });
    });
    const f = checkModelRecords(branch, { base });
    expect(f.map((x) => [x.rule, x.message.template, x.actual])).toEqual([['CC-010', 'example-field-uncovered', { entity: 'CoreSymbol', field: 'description' }]]);
    expect(checkModelRecords(base, { base })).toEqual([]);
  });

  it('TC-E61-05 a relation ID with no record in the related entity gives CC-010', async () => {
    const t = await entityTree((f) => {
      withLpRecords(f);
      put(f, 'model/LpSymbol/examples.yaml', { orphan: { id: 12, lpId: 99, symbolId: 1, lpSymbolName: 'X' } });
    });
    const f = checkModelRecords(t);
    expect(f.map((x) => [x.message.template, (x.actual as Obj).field, (x.actual as Obj).id])).toEqual([['example-relation-missing', 'lpId', 99]]);
    expect(f[0]!.location).toMatchObject({ file: 'api/model/LpSymbol/examples.yaml', pointer: '/orphan/lpId' });
    // a related entity without any examples file: every relation to it is unresolved
    const t2 = await entityTree((f) => put(f, 'model/LpSymbol/examples.yaml', { a: { id: 1, lpId: 3, symbolId: 2, lpSymbolName: 'A' } }));
    expect(checkModelRecords(t2).map((x) => (x.actual as Obj).field)).toEqual(['lpId']);
  });

  it('TC-E61-06 _examples/ overrides for parameters, non-entity payloads and scenarios still bundle', async () => {
    const t = await entityTree((f) => {
      put(f, 'paths/v1/core/symbols/_examples/parameter.limit.small.yaml', { value: 10 });
      put(f, 'paths/v1/core/symbols/_examples/response-400.application-json.missing.yaml', { summary: 'Missing field', value: { code: 'CpFieldRequired', message: 'name is required', params: { field: 'name' } } });
      put(f, 'paths/v1/core/symbols/_examples/response-200.application-json.empty.yaml', { summary: 'Empty list scenario', value: { symbols: [], totalCount: 0 } });
      put(f, 'paths/v1/core/symbols/getApiV1CoreSymbols.yaml', {
        'x-aspec-route': 'GET /api/v1/core/symbols', summary: 'List',
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer' }, examples: { small: { $ref: './_examples/parameter.limit.small.yaml' } } }],
        responses: {
          '200': { description: 'Symbols', content: { 'application/json': { schema: { $ref: './_schemas/CoreSymbolList.yaml' }, examples: { empty: { $ref: './_examples/response-200.application-json.empty.yaml' } } } } },
          '400': { description: 'Bad', content: { 'application/json': { schema: { $ref: '../../../../shared/errors/CpError.yaml' }, examples: { missing: { $ref: './_examples/response-400.application-json.missing.yaml' } } } } },
        },
      });
    });
    expect(t.findings).toEqual([]);
    const r = await bundleOf(t);
    expect(r.findings.filter((f) => f.level === 'E')).toEqual([]);
    const get = op(r.doc, '/api/v1/core/symbols', 'get');
    expect(((get.parameters as Obj[])[0]!.examples as Obj).small).toEqual({ value: 10 });
    expect(exampleValues(media(get, '200'))).toEqual({ empty: { symbols: [], totalCount: 0 } });
    expect(exampleValues(media(get, '400')).missing).toMatchObject({ code: 'CpFieldRequired' });
    expect(r.findings.filter((f) => f.rule === 'CC-010')).toEqual([]);
  });

  it('TC-E61-07 migration of the cBridge examples: entity records vs overrides', async () => {
    const doc = parse(cbridgeContractText()) as Obj;
    const all: { value: unknown; where: 'media' | 'parameter' | 'schema'; status?: string }[] = [];
    const walk = (v: unknown, path: string[]) => {
      if (Array.isArray(v)) { v.forEach((x, i) => walk(x, [...path, String(i)])); return; }
      if (!isPlainObject(v)) return;
      const parentIsMedia = path.includes('content') && path[path.length - 2] === 'content';
      if (isPlainObject(v.examples) && !('type' in v) && !('properties' in v)) for (const e of Object.values(v.examples)) if (isPlainObject(e) && 'value' in e) all.push({ value: e.value, where: parentIsMedia ? 'media' : 'parameter', ...(path.includes('responses') ? { status: path[path.indexOf('responses') + 1] } : {}) });
      if ('example' in v && !('type' in v)) all.push({ value: v.example, where: parentIsMedia ? 'media' : 'parameter' });
      for (const [k, x] of Object.entries(v)) if (k !== 'examples' && k !== 'example') walk(x, [...path, k]);
    };
    walk(doc, []);
    const distinct = new Set(all.map((e) => canonicalJson(e.value)));
    // a record candidate is an object with an id-like key in a success JSON body, or such an object inside an array or envelope
    const records = new Set<string>();
    let fromRecords = 0;
    const idKey = (o: Obj) => Object.keys(o).find((k) => k === 'id' || /^[a-z]+Id$/.test(k));
    const collect = (v: unknown, acc: Obj[]) => {
      if (Array.isArray(v)) { v.forEach((x) => collect(x, acc)); return; }
      if (!isPlainObject(v)) return;
      if (idKey(v)) { acc.push(v); return; }
      for (const x of Object.values(v)) if (Array.isArray(x)) collect(x, acc);
    };
    for (const e of all) {
      if (e.where !== 'media' || (e.status && !/^2/.test(e.status))) continue;
      const acc: Obj[] = [];
      collect(e.value, acc);
      if (!acc.length) continue;
      fromRecords++;
      for (const o of acc) records.add(canonicalJson(o));
    }
    measure('E-61', 'cbridge.exampleObjects', all.length);
    measure('E-61', 'cbridge.distinctValues', distinct.size);
    measure('E-61', 'cbridge.examplesProjectable', fromRecords);
    measure('E-61', 'cbridge.examplesOverrides', all.length - fromRecords);
    measure('E-61', 'cbridge.recordCandidates', records.size);
    note('E-61', `TC-E61-07 (estimate from the published contract, not from the H4 entity tree): ${all.length} example objects, ${distinct.size} distinct values; ${fromRecords} are success JSON bodies made of id-carrying objects and become projections of ${records.size} candidate records (before merging records of one entity across endpoints); ${all.length - fromRecords} stay local overrides (error bodies, parameters, validation and import results, CSV). The 2,266 example files of the copy tree are these objects multiplied by copies. The equality gate (E-33, track M) must treat replaced examples as decided changes; that case is owned by E-33.`);
    const cb = await cbridgeEntityTree();
    if (cb) {
      const recs = loadModelRecords(cb);
      measure('E-61', 'cbridgeEntity.records', [...recs.byEntity.values()].reduce((n, m) => n + m.size, 0));
      measure('E-61', 'cbridgeEntity.entitiesWithRecords', recs.byEntity.size);
      if (!recs.byEntity.size) note('E-61', 'TC-E61-07 (cBridge H4): the inferred entity tree has no model/<E>/examples.yaml yet; its examples stayed as local operation examples, so the migration figure above is the estimate from the contract. The H4 bundle reports 38 local examples that do not validate against their position (CC-010 warnings in bundle, e.g. getApiV1Clients: error bodies listed as examples of the 200 response, enum values outside ClientTypeEnum): contract example defects the check would surface on migration.');
    }
    expect(all.length).toBeGreaterThan(100);
  });

  it('TC-E61-08 the mock seeds its stores with the same records', async () => {
    const t = await entityTree(withLpRecords);
    const r = await bundleOf(t, { allof: 'keep' });
    const mock = createMock(r.doc!, { tree: t });
    const list = await mock.handle({ method: 'GET', path: '/api/v1/core/symbols', headers: {} });
    expect(list.status).toBe(200);
    // what the mock serves equals the bundle's projected example
    expect(list.body).toEqual(exampleValues(media(op(r.doc, '/api/v1/core/symbols', 'get'), '200')).all);
    const one = await mock.handle({ method: 'GET', path: '/api/v1/core/symbols/1', headers: {} });
    expect(one.body).toEqual(exampleValues(media(op(r.doc, '/api/v1/core/symbols/{symbol_id}', 'get'), '200')).eurusd);
  });
});
