import { describe, it, expect } from 'vitest';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { bundleTree, bundleOutputs, verifyBundle, writeOutputSet, verifyOutputSet, lookupSourceMap } from '../../src/bundle/bundle.ts';
import { entityIndex } from '../../src/entity/model.ts';
import { normalizeViews } from '../../src/entity/normalize.ts';
import { assembleAndInline } from '../../src/bundle/bundle.ts';
import { openApiAjv } from '../../src/util/ajv.ts';
import { isPlainObject } from '../../src/util/canon.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { measure, note, tempDir, rmDir, timeAsync } from '../lib.ts';
import { put, entityTree, bundleOf, cbridgeEntityTree } from './fixture.ts';
import { synthesize } from '../../src/mock/data.ts';
import { join } from 'node:path';

type Obj = Record<string, unknown>;
const schemasOf = (doc: Obj | undefined) => ((doc!.components as Obj).schemas as Obj);
const M4 = '../../../../';
const hasKey = (v: unknown, key: string): boolean => {
  if (Array.isArray(v)) return v.some((x) => hasKey(x, key));
  if (!isPlainObject(v)) return false;
  return Object.entries(v).some(([k, x]) => k === key || hasKey(x, key));
};
const hasFalseSchema = (v: unknown): boolean => {
  if (Array.isArray(v)) return v.some(hasFalseSchema);
  if (!isPlainObject(v)) return false;
  if (isPlainObject(v.properties) && Object.values(v.properties).some((x) => x === false)) return true;
  return Object.values(v).some(hasFalseSchema);
};

describe('E-36 view normalization in bundle, naming and source maps', () => {
  it('TC-E36-01 every view becomes one flat component named <Entity><View>; entities keep <Entity>', async () => {
    const t = await entityTree();
    const idx = entityIndex(t);
    for (const allof of ['keep', 'merge'] as const) {
      const { value: r, ms } = await timeAsync(() => bundleOf(t, { allof }));
      expect(r.blocked).toBe(false);
      const s = schemasOf(r.doc);
      measure('E-36', `harness.${allof}.ms`, Math.round(ms));
      const used = [...r.views!.values()].filter((c) => c.kind === 'view');
      // every view used by an operation appears exactly once, flat, under its <Entity><View> name
      for (const c of used) {
        expect(idx.views.has(c.source)).toBe(true);
        expect(c.name).toBe(c.source);
        expect(Array.isArray((s[c.name] as Obj).allOf)).toBe(false);
      }
      expect(used.map((c) => c.name).sort()).toEqual(['CoreSymbolCreate', 'CoreSymbolRead', 'CoreSymbolSummary', 'CoreSymbolUpdate', 'LpCreate', 'LpRead', 'LpSymbolCreate', 'LpSymbolRead', 'ScheduleRead', 'ScheduleSummary']);
      for (const e of idx.entities.keys()) expect(s[e]).toBeDefined();
      expect(hasFalseSchema(r.doc)).toBe(false);
      measure('E-36', `harness.${allof}.components`, Object.keys(s).length);
    }
    // unused view (Schedule/read) still normalized (the bundle keeps every tree component unless removeUnused)
    const r = await bundleOf(t);
    expect(r.views!.get('ScheduleRead')?.kind).toBe('view');

    // differential (kill criterion input): raw view (assembled, allOf as authored) vs normalized component, with
    // exclusions kept as `false` and position filtering off, agree on generated instances
    const st = await assembleAndInline(t);
    const n = normalizeViews(t, st.doc, st.origins, { exclusions: 'forbid', positions: false });
    const ajv = openApiAjv();
    const compile = (doc: Obj, name: string) => ajv.compile({ $ref: `#/components/schemas/${name}`, components: doc.components } as object);
    const records = [
      { id: 1, name: 'EURUSD', symbolGroup: 'fx', baseAsset: 'EUR', quoteAsset: 'USD', volumeDigits: 2, priceDigits: 5, scheduleId: 7, updatedAt: 1 },
      { name: 'X', baseAsset: 'A', quoteAsset: 'B', volumeDigits: 21, priceDigits: 6 },
      { name: '', baseAsset: 'A', quoteAsset: 'B', volumeDigits: 0, priceDigits: 0, schedule: { id: 1, name: 'w' } },
      { id: 2, name: 'n', schedule: { id: 1, name: 'w', timezone: 'UTC' } },
      { id: 3, name: 'n', lpId: 1, symbolId: 2, lpSymbolName: 's', enabled: true, timezone: 'UTC' },
      {},
    ];
    let checks = 0; let disagree = 0;
    for (const v of idx.views.keys()) {
      const raw = compile(st.doc, v);
      const norm = compile(n.doc, v);
      for (const rec of records) {
        for (const drop of [undefined, ...Object.keys(rec)]) {
          const inst = { ...rec } as Obj;
          if (drop) delete inst[drop];
          checks++;
          if ((raw(inst) as boolean) !== (norm(inst) as boolean)) disagree++;
        }
      }
    }
    measure('E-36', 'differential.checks', checks);
    measure('E-36', 'differential.disagreements', disagree);
    expect(disagree).toBe(0);

    const cb = await cbridgeEntityTree();
    if (!cb) note('E-36', 'TC-E36-01: the cBridge entity tree (H4, test/fixtures/cbridge-entity/) did not exist when this ran; the case ran on the harness entity tree. Re-run after track M writes H4.');
    else {
      const { value: rc, ms } = await timeAsync(() => bundleOf(cb, { allof: 'keep' }));
      measure('E-36', 'cbridge.ms', Math.round(ms));
      measure('E-36', 'cbridge.blocked', rc.blocked);
      measure('E-36', 'cbridge.findings', rc.findings.filter((f) => f.level === 'E').map((f) => f.rule));
      if (rc.doc) {
        const views = [...(rc.views?.values() ?? [])];
        measure('E-36', 'cbridge.components', Object.keys(schemasOf(rc.doc)).length);
        measure('E-36', 'cbridge.viewComponents', views.filter((c) => c.kind === 'view').length);
        measure('E-36', 'cbridge.projections', views.filter((c) => c.kind === 'projection').length);
        measure('E-36', 'cbridge.entities', views.filter((c) => c.kind === 'entity').length);
        expect(views.filter((c) => c.kind !== 'entity').every((c) => !Array.isArray((schemasOf(rc.doc)[c.name] as Obj).allOf))).toBe(true);
        // the same differential on every cBridge view: synthesized instances and per-field mutations
        const cst = await assembleAndInline(cb);
        const cn = normalizeViews(cb, cst.doc, cst.origins, { exclusions: 'forbid', positions: false });
        let cChecks = 0; const cDis: string[] = [];
        for (const c of views.filter((x) => x.kind === 'view')) {
          const raw = compile(cst.doc, c.source);
          const norm = compile(cn.doc, c.source);
          const base = synthesize(cn.doc, { $ref: `#/components/schemas/${c.source}` });
          const insts: unknown[] = [base, {}];
          const ps = (schemasOf(cn.doc)[c.source] as Obj).properties as Obj | undefined;
          if (isPlainObject(base) && ps) for (const k of Object.keys(ps)) { const w = { ...base }; delete w[k]; insts.push(w, { ...base, [k]: null }, { ...base, [k]: 'x'.repeat(300) }, { ...base, [k]: -1 }); }
          for (const inst of insts) { cChecks++; if ((raw(inst) as boolean) !== (norm(inst) as boolean)) cDis.push(c.source); }
        }
        measure('E-36', 'cbridge.differential.checks', cChecks);
        measure('E-36', 'cbridge.differential.disagreements', cDis.length);
        measure('E-36', 'cbridge.differential.views', [...new Set(cDis)].slice(0, 10));
        expect(cDis).toEqual([]);
        expect(JSON.stringify(rc.doc)).not.toMatch(/"#\/components\/schemas\/[^"/]+\//);
        note('E-36', 'TC-E36-01 (cBridge H4): allof-merge 0.6.8 answers a second use of an already merged subschema with a JSON-pointer $ref into the first place it was merged (#/components/schemas/ClientUpdate/properties/settings/anyOf/0, UserSummary.lastName → UserSummary/properties/firstName). The v1.8 render output has the same pointers. Normalization inlines them for its components, because they break when a view is split into Request/Response and generators cannot name them (the Java generator failed to compile on them before the fix). The render-output compose step should do the same (src/compose, not in this lane).');
      }
    }
  });

  it('TC-E36-02 a view used in request and response with readOnly fields splits into …Request and …Response; without such fields it stays one', async () => {
    const t = await entityTree((f) => {
      // PUT answers with the update view as well
      put(f, 'paths/v1/core/symbols/putApiV1CoreSymbol.yaml', {
        'x-aspec-route': 'PUT /api/v1/core/symbols/{symbol_id}', summary: 'Update', parameters: [{ name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: `${M4}model/CoreSymbol/views/update.yaml` } } } },
        responses: { '200': { description: 'Updated', content: { 'application/json': { schema: { $ref: `${M4}model/CoreSymbol/views/update.yaml` } } } } },
      });
      // a view without readOnly/writeOnly fields, used in both positions
      put(f, 'model/Lp/views/rename.yaml', { allOf: [{ $ref: '../Lp.yaml' }, { required: ['name'], properties: { id: false, enabled: false } }] });
      put(f, 'paths/v1/lps/postApiV1Lps.yaml', {
        'x-aspec-route': 'POST /api/v1/lps', summary: 'Create an LP',
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '../../../model/Lp/views/rename.yaml' } } } },
        responses: { '201': { description: 'Created', content: { 'application/json': { schema: { $ref: '../../../model/Lp/views/rename.yaml' } } } } },
      });
    });
    const r = await bundleOf(t);
    expect(r.blocked).toBe(false);
    const s = schemasOf(r.doc);
    expect(s.CoreSymbolUpdate).toBeUndefined();
    expect(Object.keys((s.CoreSymbolUpdateRequest as Obj).properties as Obj)).not.toContain('id');
    expect(Object.keys((s.CoreSymbolUpdateRequest as Obj).properties as Obj)).not.toContain('updatedAt');
    expect(Object.keys((s.CoreSymbolUpdateResponse as Obj).properties as Obj)).toContain('id');
    const put0 = ((r.doc!.paths as Obj)['/api/v1/core/symbols/{symbol_id}'] as Obj).put as Obj;
    expect(JSON.stringify(put0.requestBody)).toContain('CoreSymbolUpdateRequest');
    expect(JSON.stringify(put0.responses)).toContain('CoreSymbolUpdateResponse');
    expect(s.LpRename).toBeDefined();
    expect(s.LpRenameRequest).toBeUndefined();
    // the split propagates to containers used in both positions: none here, the envelope is response-only
    expect(r.views!.get('CoreSymbolUpdateRequest')!.annotation.filtered).toEqual(['id', 'updatedAt']);
    note('E-36', 'TC-E36-02: the split is decided per component by position analysis over the whole document (operations, then component references transitively). Webhook and callback request bodies are treated as response positions (the API sends them) and their responses as request positions; the EMD should say so. A container (envelope) that reaches a split view and is used in both positions is split as well, so references stay exact.');
  });

  it('TC-E36-03 an inline projection in an operation becomes <OperationIdPascal><Slot>', async () => {
    const t = await entityTree((f) => {
      put(f, 'paths/v1/core/symbols/getApiV1CoreSymbol.yaml', {
        'x-aspec-route': 'GET /api/v1/core/symbols/{symbol_id}', summary: 'Get', parameters: [{ name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Symbol', content: { 'application/json': { schema: { allOf: [{ $ref: `${M4}model/CoreSymbol/views/read.yaml` }, { properties: { schedule: false } }] } } } } },
      });
      put(f, 'paths/v1/schedules/getApiV1Schedules.yaml', {
        'x-aspec-route': 'GET /api/v1/schedules', summary: 'List',
        responses: { '200': { description: 'Schedules', content: { 'application/json': { schema: { type: 'array', items: { allOf: [{ $ref: '../../../model/Schedule/views/read.yaml' }, { properties: { timezone: { maxLength: 32 } } }] } } } } } },
      });
    });
    const r = await bundleOf(t);
    expect(r.blocked).toBe(false);
    const s = schemasOf(r.doc);
    expect(s.GetApiV1CoreSymbolResponse).toBeDefined();
    expect(Object.keys((s.GetApiV1CoreSymbolResponse as Obj).properties as Obj)).not.toContain('schedule');
    expect(s.GetApiV1SchedulesResponseItem).toBeDefined();
    expect(((s.GetApiV1SchedulesResponseItem as Obj).properties as Obj).timezone).toMatchObject({ maxLength: 32 });
    const ann = r.views!.get('GetApiV1CoreSymbolResponse')!.annotation;
    expect(ann).toMatchObject({ entity: 'CoreSymbol', base: 'CoreSymbolRead', excluded: ['schedule'] });
    expect((s.GetApiV1CoreSymbolResponse as Obj)['x-aspec-view']).toMatchObject({ entity: 'CoreSymbol', base: 'CoreSymbolRead' });
    // the projection's origin is the operation file
    const sm = r.sourceMap('openapi.yaml');
    expect(lookupSourceMap(sm, '/components/schemas/GetApiV1CoreSymbolResponse')?.file).toBe('api/paths/v1/core/symbols/getApiV1CoreSymbol.yaml');
  });

  it('TC-E36-04 name collisions resolve deterministically with a BD-006 finding', async () => {
    const edit = (f: Record<string, string>) => {
      put(f, 'paths/v1/core/symbols/getApiV1CoreSymbol.yaml', {
        'x-aspec-route': 'GET /api/v1/core/symbols/{symbol_id}', summary: 'Get', parameters: [{ name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer' } }],
        responses: { '200': { description: 'Symbol', content: { 'application/json': { schema: { allOf: [{ $ref: `${M4}model/CoreSymbol/views/read.yaml` }, { properties: { schedule: false } }] } } } } },
      });
      // a local payload already named like the projection
      put(f, 'paths/v1/core/symbols/_schemas/GetApiV1CoreSymbolResponse.yaml', { type: 'object', properties: { x: { type: 'string' } } });
      // a view whose name equals the request variant of another view
      put(f, 'model/CoreSymbol/views/updateRequest.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['name'] }] });
      put(f, 'paths/v1/core/symbols/putApiV1CoreSymbol.yaml', {
        'x-aspec-route': 'PUT /api/v1/core/symbols/{symbol_id}', summary: 'Update', parameters: [{ name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: `${M4}model/CoreSymbol/views/update.yaml` } } } },
        responses: { '200': { description: 'Updated', content: { 'application/json': { schema: { $ref: `${M4}model/CoreSymbol/views/update.yaml` } } } } },
      });
    };
    const a = await bundleOf(await entityTree(edit));
    const b = await bundleOf(await entityTree(edit));
    expect(a.text).toBe(b.text);
    const s = schemasOf(a.doc);
    expect(s.GetApiV1CoreSymbolResponse2).toBeDefined();
    expect(s.CoreSymbolUpdateRequest2).toBeDefined();
    expect(s.CoreSymbolUpdateResponse).toBeDefined();
    const bd = a.findings.filter((f) => f.rule === 'BD-006');
    expect(bd.map((f) => (f.actual as Obj).used).sort()).toEqual(['CoreSymbolUpdateRequest2', 'GetApiV1CoreSymbolResponse2']);
    expect(bd.every((f) => f.level === 'W')).toBe(true);
    note('E-36', 'TC-E36-04: collisions get the next free numbered name (`…2`, `…3`) in code-point order of the sources and a BD-006 warning (new rule ID proposed: "generated component name taken"). A lint rule should reject view names ending in Request/Response, which removes the split clash at the source.');
  });

  it('TC-E36-05 the source map of a normalized property points to the entity file and the view file of each tightening', async () => {
    const t = await entityTree();
    const r = await bundleOf(t, { allof: 'merge' });
    const pd = r.origins.lookupAll('/components/schemas/CoreSymbolCreate/properties/priceDigits')!;
    expect(pd.map((o) => o.file).sort()).toEqual(['api/model/CoreSymbol/CoreSymbol.yaml', 'api/model/CoreSymbol/views/create.yaml']);
    const sm = r.sourceMap('openapi.yaml');
    expect(lookupSourceMap(sm, '/components/schemas/CoreSymbolCreate/properties/priceDigits/maximum')).toMatchObject({ file: 'api/model/CoreSymbol/views/create.yaml' });
    expect(lookupSourceMap(sm, '/components/schemas/CoreSymbolCreate/properties/priceDigits/minimum')).toMatchObject({ file: 'api/model/CoreSymbol/CoreSymbol.yaml', pointer: '/properties/priceDigits/minimum' });
    expect(lookupSourceMap(sm, '/components/schemas/CoreSymbolCreate/required')?.file).toBe('api/model/CoreSymbol/views/create.yaml');
    expect(lookupSourceMap(sm, '/components/schemas/CoreSymbolRead/properties/schedule')?.file).toBe('api/model/CoreSymbol/views/read.yaml');
    expect(lookupSourceMap(sm, '/components/schemas/CoreSymbolRead/properties/name/maxLength')?.file).toBe('api/model/CoreSymbol/CoreSymbol.yaml');
    // every pointer of every normalized view maps to a file of the model
    let mapped = 0; let total = 0;
    for (const c of r.views!.values()) {
      const walk = (v: unknown, p: string) => {
        total++;
        const o = lookupSourceMap(sm, p);
        if (o && o.file.startsWith('api/model/')) mapped++;
        if (isPlainObject(v)) for (const [k, x] of Object.entries(v)) walk(x, `${p}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`);
        else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}/${i}`));
      };
      walk(schemasOf(r.doc)[c.name], `/components/schemas/${c.name}`);
    }
    measure('E-36', 'sourcemap.viewPointers', total);
    measure('E-36', 'sourcemap.mappedToModel', mapped);
    expect(mapped).toBe(total);
  });

  it('TC-E36-06 generator output: views normalized, inheritance allOf kept', async () => {
    const t = await entityTree((f) => {
      put(f, 'paths/v1/lps/_schemas/LpStatusBase.yaml', { type: 'object', required: ['kind'], properties: { kind: { type: 'string' } } });
      put(f, 'paths/v1/lps/_schemas/LpStatus.yaml', { allOf: [{ $ref: './LpStatusBase.yaml' }, { properties: { up: { type: 'boolean' } } }] });
      put(f, 'paths/v1/lps/getApiV1Lps.yaml', { 'x-aspec-route': 'GET /api/v1/lps', summary: 'List LPs', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: './_schemas/LpStatus.yaml' } } } } } });
    });
    const keep = await bundleOf(t, { allof: 'keep' });
    const merge = await bundleOf(t, { allof: 'merge' });
    expect(Array.isArray((schemasOf(keep.doc).LpStatus as Obj).allOf)).toBe(true);
    expect(Array.isArray((schemasOf(merge.doc).LpStatus as Obj).allOf)).toBe(false);
    for (const n of ['CoreSymbolCreate', 'LpRead', 'LpSymbolRead']) expect(Array.isArray((schemasOf(keep.doc)[n] as Obj).allOf)).toBe(false);
    expect(keep.views!.has('LpStatus')).toBe(false);
    note('E-36', 'TC-E36-06 rule: an allOf is a view composition when one of its members reaches an entity component (model/<E>/<E>.yaml) through $ref chains and nested allOf; every other allOf is inheritance and stays in the generator output. Decision 3 holds for non-entity schemas; for entity projections it is replaced by the x-aspec-view annotation, which carries the relation the allOf expressed.');
  });

  it('TC-E36-07 x-aspec-view in the generator output only, with the values of the view file', async () => {
    const t = await entityTree();
    const [keep, merge] = await bundleOutputs(t, [{ allof: 'keep' }, { allof: 'merge' }]);
    expect(hasKey(merge!.doc, 'x-aspec-view')).toBe(false);
    expect(hasKey(merge!.doc, 'x-apispec-view')).toBe(false);
    const s = schemasOf(keep!.doc);
    const idx = entityIndex(t);
    for (const [name, spec] of idx.views) {
      const a = (s[name] as Obj)?.['x-aspec-view'] as Obj | undefined;
      if (!a) continue;
      expect(a.entity).toBe(spec.entity);
      expect((a.excluded as string[] | undefined) ?? []).toEqual([...spec.excluded].sort());
      const filtered = (a.filtered as string[] | undefined) ?? [];
      expect([...((a.required as string[] | undefined) ?? []), ...filtered.filter((x) => spec.required.includes(x))].sort()).toEqual([...spec.required].sort());
      expect((a.tightened as Obj | undefined) ?? {}).toEqual(spec.tightened);
      expect((a.embedded as Obj | undefined) ?? {}).toEqual(spec.embedded);
    }
    expect((s.CoreSymbolCreate as Obj)['x-aspec-view']).toEqual({ entity: 'CoreSymbol', view: 'create', position: 'request', required: ['baseAsset', 'name', 'priceDigits', 'quoteAsset', 'volumeDigits'], excluded: ['scheduleId'], filtered: ['id', 'updatedAt'], tightened: { priceDigits: { maximum: 5 } } });
    note('E-36', 'TC-E36-07: the annotation is named x-aspec-view (EMD 0.4 §3.7/§7 say x-apispec-view; rename the EMD). EMD entityVersion becomes entityRevision (x-aspec-rev.revision, EMD 0.4 §3.5). Fields: entity, entityRevision, view (file short name, v<n>/ kept), base (projections), position (when filtered for one position), required (minus position-filtered), excluded (false or dropped by a closed view), filtered (readOnly/writeOnly dropped by position), tightened, embedded (final component names), added, closed.');
  });

  it('TC-E36-08 bundle --verify and bundle.json hashes are unchanged; v1.8 trees bundle byte-identically', async () => {
    const t = await entityTree();
    const v = await verifyBundle(t, { allof: 'keep' });
    expect(v.identical).toBe(true);
    const [keep, merge] = await bundleOutputs(t, [{ allof: 'keep' }, { allof: 'merge' }]);
    const dir = tempDir();
    try {
      const out = join(dir, 'dist');
      await writeOutputSet(t, out, [
        { name: 'generator', file: 'openapi.generator.yaml', text: keep!.text, sourceMap: keep!.sourceMap('openapi.generator.yaml') },
        { name: 'render', file: 'openapi.yaml', text: merge!.text, sourceMap: merge!.sourceMap('openapi.yaml') },
      ]);
      expect(verifyOutputSet(out)).toEqual({ ok: true, problems: [] });
    } finally { rmDir(dir); }
    // v1.8 sample tree: default bundle equals views: 'off'
    const st = await loadTree(new MemoryStore(sampleTreeFiles()));
    for (const allof of ['keep', 'merge'] as const) {
      const a = await bundleTree(st, { allof });
      const b = await bundleTree(st, { allof, views: 'off' });
      expect(a.text).toBe(b.text);
      expect(a.views).toBeUndefined();
    }
    // entity tree with views off is the pre-normalization bundle (views keep allOf in the generator output)
    const off = await bundleOf(t, { views: 'off' });
    expect(Array.isArray((schemasOf(off.doc).CoreSymbolCreate as Obj).allOf)).toBe(true);
  });

  it('TC-E36-09 allof-merge gaps inside views are BD-001/BD-003', async () => {
    const withView = async (over: Obj, fields?: Obj) => bundleOf(await entityTree((f) => {
      if (fields) put(f, 'model/Lp/Lp.yaml', { 'x-aspec-entity': { name: 'Lp' }, type: 'object', properties: { id: { type: 'integer', readOnly: true }, name: { type: 'string', format: 'hostname' }, enabled: { type: 'boolean' }, ...fields } });
      put(f, 'model/Lp/views/create.yaml', { allOf: [{ $ref: '../Lp.yaml' }, over] });
    }), { allof: 'keep' });
    const rules = (r: Awaited<ReturnType<typeof withView>>) => r.findings.filter((f) => f.rule.startsWith('BD-') && f.level === 'E').map((f) => `${f.rule}:${f.location.file ?? ''}`);
    // differing format
    const fmt = await withView({ properties: { name: { format: 'email' } } }, {});
    expect(rules(fmt)).toContain('BD-003:api/model/Lp/Lp.yaml');
    expect(fmt.blocked).toBe(true);
    // if/then/else in the override
    const cond = await withView({ if: { properties: { enabled: { const: true } } }, then: { required: ['name'] } });
    expect(rules(cond).some((x) => x.startsWith('BD-003'))).toBe(true);
    // oneOf contradiction: every branch removed by the tightening
    const one = await withView({ properties: { mode: { type: 'boolean' } } }, { mode: { oneOf: [{ type: 'string' }, { type: 'integer' }] } });
    expect(rules(one).some((x) => x.startsWith('BD-001'))).toBe(true);
    // empty interval: view maximum below entity minimum (TC-E35-05)
    const iv = await withView({ properties: { prio: { maximum: 0 } } }, { prio: { type: 'integer', minimum: 1 } });
    expect(rules(iv).some((x) => x.startsWith('BD-001'))).toBe(true);
    // required but excluded is a contradiction as well
    const rx = await withView({ required: ['enabled'], properties: { enabled: false } });
    expect(rules(rx).some((x) => x.startsWith('BD-001'))).toBe(true);
    note('E-36', 'TC-E36-09: the existing allof-merge adapter already detects the gaps inside views (format: BD-003, if/then/else: BD-003, oneOf branches removed: BD-001, empty interval: BD-001); normalization adds BD-001 for a field that is required and excluded (false or outside a closed view). Findings point to the entity or view file through the reconstructed origins.');
    note('E-36', 'KILL-CRITERION (E-36): not met. Normalization is exact on the harness entity tree and on the 222 views of the cBridge entity tree (H4): the raw-view vs normalized differential (exclusions kept as false, positions off) has 0 disagreements (see measurements differential.* and cbridge.differential.*); with the default drop of false properties the only differences are the documented ones (excluded and position-filtered fields are absent instead of forbidden, EMD §3.3 last paragraph). Every pointer of every normalized view maps back to a model file through the source map (TC-E36-05).');
  });
});
