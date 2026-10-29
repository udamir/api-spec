import { describe, it, expect } from 'vitest';
import { classifyEntityChange, summary, type EntityChangeReport } from '../../src/entity/classify.ts';
import { entityIndex } from '../../src/entity/model.ts';
import { fieldReach, propagationDecisions } from '../../src/entity/semantics/propagation.ts';
import { entityTreeFiles } from '../../test/harness/entityTree.ts';
import { edit, readValue, treeOf, type Files } from './files.ts';
import { ALL_FIELDS, ENTITY_FILE, EXPOSING, VIEW_FILES, tenViewFiles } from './fixture.ts';
import { measure, note } from '../lib.ts';

const E = 'E-38';
const desc = { type: 'string', maxLength: 256 };
const addDescription = (f: Files) => edit(f, ENTITY_FILE, (v) => { v.properties.description = desc; });
const run = async (a: Files, b: Files) => classifyEntityChange(await treeOf(a), await treeOf(b));
const changedEndpoints = (r: EntityChangeReport) => r.endpoints.map((e) => e.endpoint);
const viewName = (file: string) => 'CoreSymbol' + file.replace(/^.*\/views\//, '').replace(/\.yaml$/, '').replace(/^./, (c) => c.toUpperCase());

/** Closed form of an open view: kept fields listed in the override member, `unevaluatedProperties: false`. */
function closeView(v: { allOf: [unknown, Record<string, any>?] }, fields: string[]): unknown {
  const over = v.allOf[1] ?? {};
  const props: Record<string, unknown> = {};
  for (const f of fields) if (over.properties?.[f] !== false) props[f] = over.properties?.[f] ?? {};
  for (const [k, s] of Object.entries(over.properties ?? {})) if (!fields.includes(k) && s !== false) props[k] = s;
  return { allOf: [v.allOf[0], { ...(over.required ? { required: over.required } : {}), properties: props, unevaluatedProperties: false }] };
}
function closeAll(f: Files, which: string[] = VIEW_FILES): Files {
  for (const p of which) f = edit(f, p, (v) => closeView(v, ALL_FIELDS));
  return f;
}
const endpointsOfViews = async (f: Files, views: string[]) => {
  // endpoints whose normalized body changes when the given views change: measured by a marker edit on each view
  let g = f;
  for (const v of views) g = edit(g, VIEW_FILES.find((p) => viewName(p) === v)!, (x) => { x.allOf[1] = { ...(x.allOf[1] ?? {}), description: `marker ${v}` }; });
  return changedEndpoints(await run(f, g)).sort();
};

describe('E-38 change propagation and per-endpoint classification', () => {
  it('TC-E38-01 field propagation: a new entity field leaks into every open view; two remedies measured', async () => {
    const base = tenViewFiles();
    const tBase = await treeOf(base);
    expect(tBase.findings).toEqual([]);
    const idx0 = entityIndex(tBase);
    expect(idx0.entities.get('CoreSymbol')!.views.size).toBe(10);
    const wanted = (await endpointsOfViews(base, EXPOSING));

    // no action: the field reaches all 10 views
    const leak = addDescription(base);
    const reach = fieldReach(idx0, entityIndex(await treeOf(leak)));
    expect(reach).toHaveLength(1);
    expect(reach[0]!.reaches).toHaveLength(10);
    const leakR = await run(base, leak);
    const leaked = changedEndpoints(leakR).filter((e) => !wanted.includes(e));
    measure(E, 'TC-01 views reached without action', reach[0]!.reaches.length);
    measure(E, 'TC-01 endpoints changed without action', leakR.endpoints.length);
    measure(E, 'TC-01 endpoints that should not have changed (leak)', leaked.length);
    expect(leaked.length).toBeGreaterThan(0);

    // remedy A: closed views (kept fields listed, unevaluatedProperties: false); closing is publish-neutral
    const closed = closeAll(base);
    const neutral = await run(base, closed);
    expect(neutral.endpoints).toEqual([]);
    const closedPlus = addDescription(closed);
    const reachA = fieldReach(entityIndex(await treeOf(closed)), entityIndex(await treeOf(closedPlus)));
    expect(reachA[0]!.reaches).toEqual([]);
    expect((await run(closed, closedPlus)).endpoints).toEqual([]);
    let a = closedPlus;
    for (const v of EXPOSING) a = edit(a, VIEW_FILES.find((p) => viewName(p) === v)!, (x) => { x.allOf[1].properties.description = {}; });
    const aR = await run(closed, a);
    expect(changedEndpoints(aR).sort()).toEqual(wanted);

    // remedy B: open views + a decision rule (ME-013): every reached view states exclude (`false`) or include (listed)
    const decisions0 = propagationDecisions(idx0, entityIndex(await treeOf(leak)));
    const undecided0 = decisions0.filter((d) => d.state === 'undecided');
    expect(undecided0).toHaveLength(10);
    let b = leak;
    for (const p of VIEW_FILES) b = edit(b, p, (x) => { x.allOf[1] = x.allOf[1] ?? {}; x.allOf[1].properties = { ...(x.allOf[1].properties ?? {}), description: EXPOSING.includes(viewName(p)) ? {} : false }; });
    const decisions1 = propagationDecisions(idx0, entityIndex(await treeOf(b)));
    expect(decisions1.filter((d) => d.state === 'undecided')).toEqual([]);
    const bR = await run(base, b);
    expect(changedEndpoints(bR).sort()).toEqual(wanted);

    // hybrid: narrow views (exposing fewer than half of the entity's fields) closed, wide views open with ME-013
    const narrow = VIEW_FILES.filter((p) => {
      const v = readValue(base, p) as { allOf: [unknown, Record<string, any>?] };
      const excluded = Object.values(v.allOf[1]?.properties ?? {}).filter((s) => s === false).length;
      return ALL_FIELDS.length - excluded < ALL_FIELDS.length / 2;
    });
    const hybrid = closeAll(base, narrow);
    const hybridPlus = addDescription(hybrid);
    const reachH = fieldReach(entityIndex(await treeOf(hybrid)), entityIndex(await treeOf(hybridPlus)));
    const hR = await run(hybrid, hybridPlus);
    const hLeak = changedEndpoints(hR).filter((e) => !wanted.includes(e));
    const hMissing = wanted.filter((e) => !changedEndpoints(hR).includes(e));

    const lines = (f: Files) => VIEW_FILES.reduce((n, p) => n + f[p]!.split('\n').length - 1, 0);
    const rows = {
      noAction: { viewEdits: 0, findings: 0, leakedEndpoints: leaked.length, viewLines: lines(base) },
      closedViews: { viewEdits: EXPOSING.length, findings: 0, leakedEndpoints: 0, viewLines: lines(closed), conversionPublishNeutral: neutral.endpoints.length === 0 },
      decisionRule: { viewEdits: VIEW_FILES.length, findingsBeforeDecision: undecided0.length, leakedEndpoints: 0, viewLines: lines(base) },
      decisionRuleExcludeOnly: { viewEdits: VIEW_FILES.length - EXPOSING.length, note: 'if inclusion needs no explicit statement, only the 7 exclusions are edits, but the 3 inclusions are then implicit' },
      hybrid: { closedViews: narrow.map(viewName), openViewsReached: reachH[0]!.reaches, viewEditsNeeded: reachH[0]!.reaches.filter((v) => !EXPOSING.includes(v)).length + EXPOSING.filter((v) => !reachH[0]!.reaches.includes(v)).length, leakedEndpoints: hLeak.length, missingEndpoints: hMissing.length },
    };
    measure(E, 'TC-01 remedies', rows);
    measure(E, 'TC-01 wanted endpoints', wanted);
    note(E, `TC-01 field propagation: without action a field added to CoreSymbol reaches all 10 views and changes ${leakR.endpoints.length} endpoints, ${leaked.length} of which should not see it. Remedy A, closed views (kept fields listed in the override member with unevaluatedProperties: false): converting the 10 views is publish-neutral (0 endpoint changes), the new field reaches 0 views, exposing it takes ${EXPOSING.length} view edits and changes exactly the ${wanted.length} wanted endpoints. Remedy B, open views plus a decision rule (ME-013 "new entity field reaches view without a decision"): 10 findings, 10 edits (7 \`false\`, 3 explicit includes), same final endpoint set. Hybrid (narrow views closed, wide views open): the field reaches ${reachH[0]!.reaches.length} open views (${reachH[0]!.reaches.join(', ')}), ${rows.hybrid.viewEditsNeeded} edits needed. Decision for the EMD (measured, not assumed): a view is written closed when it keeps fewer than half of the entity's fields (summary, lookup, option, audit, export, import and pricing here) and open with \`false\` exclusions otherwise; ME-013 reports each open view a new field reaches so review sees the decision. On this fixture the hybrid needed ${rows.hybrid.viewEditsNeeded} view edits and leaked to ${rows.hybrid.leakedEndpoints} endpoints, against 3 edits for all-closed and 10 for the decision rule alone. When a new field should reach a narrow view or stay out of a wide one, the hybrid costs one edit per such view, which ME-013 points at.`);
  });

  it('TC-E38-02 field addition is classified per endpoint and position', async () => {
    const base = tenViewFiles();
    const r = await run(base, addDescription(base));
    for (const e of r.endpoints) {
      for (const c of e.changes) {
        expect(c.class).toBe('non-breaking');
        expect(c.identityPath.endsWith('/properties/description')).toBe(true);
      }
    }
    const s = summary(r);
    expect(s['POST /api/v1/core/symbols']).toEqual({ request: 'non-breaking', response: 'non-breaking' });
    expect(s['POST /api/v1/core/symbols/import']).toEqual({ request: 'non-breaking' });
    // a required field in a request view would be breaking: add it to the create view's required list as well
    const req = edit(addDescription(base), 'api/model/CoreSymbol/views/create.yaml', (v) => { v.allOf[1].required.push('description'); });
    const r2 = await run(base, req);
    expect(summary(r2)['POST /api/v1/core/symbols']!.request).toBe('breaking');
    measure(E, 'TC-02 per-endpoint classification', s);
  });

  it('TC-E38-03 tighten an entity constraint: breaking for requests, non-breaking for responses', async () => {
    const base = tenViewFiles();
    const r = await run(base, edit(base, ENTITY_FILE, (v) => { v.properties.name.maxLength = 32; }));
    const s = summary(r);
    for (const e of r.endpoints) for (const c of e.changes) {
      expect(c.rule).toBe('max-bound');
      expect(c.class).toBe(c.direction === 'response' ? 'non-breaking' : 'breaking');
    }
    expect(s['POST /api/v1/core/symbols']).toEqual({ request: 'breaking', response: 'non-breaking' });
    expect(s['GET /api/v1/core/symbols/{}']).toEqual({ response: 'non-breaking' });
    // pricing view excludes name: not reached as a change
    expect(s['PATCH /api/v1/core/symbols/{}/pricing']).toBeUndefined();
    measure(E, 'TC-03 summary', s);
  });

  it('TC-E38-04 loosen an entity constraint: opposite classification; tightening views are unaffected and say so', async () => {
    const base = tenViewFiles();
    const r = await run(base, edit(base, ENTITY_FILE, (v) => { v.properties.priceDigits.maximum = 30; }));
    const s = summary(r);
    for (const e of r.endpoints) for (const c of e.changes) expect(c.class).toBe(c.direction === 'response' ? 'breaking' : 'non-breaking');
    expect(s['GET /api/v1/core/symbols/{}']).toEqual({ response: 'breaking' });
    // create, update and pricing tighten priceDigits to 5: their endpoints keep the same normalized bodies
    expect(s['PATCH /api/v1/core/symbols/{}/pricing']).toBeUndefined();
    const abs = Object.fromEntries(r.absorbed.map((a) => [a.endpoint, a.reason]));
    expect(abs['PATCH /api/v1/core/symbols/{}/pricing']).toBe('tightened priceDigits in CoreSymbolPricing');
    // POST and PUT keep their request unchanged; only their read-view responses change
    expect(s['POST /api/v1/core/symbols']).toEqual({ response: 'breaking' });
    expect(s['PUT /api/v1/core/symbols/{}']).toEqual({ response: 'breaking' });
    measure(E, 'TC-04 summary', { changed: s, absorbed: abs });
    note(E, 'TC-04: a loosened entity bound reaches the endpoints whose views do not tighten it (responses breaking, requests non-breaking) and is absorbed by views that tighten it (create, update, pricing keep maximum 5): `classifyEntityChange` lists absorbed endpoints with the view that absorbed the change. An endpoint can be partly absorbed (POST: request absorbed by the create view, response changed through the read view), so the report is per position, not per endpoint.');
  });

  it('TC-E38-05 add a name to a view\'s required list: breaking only for request endpoints of that view', async () => {
    const base = tenViewFiles();
    const r = await run(base, edit(base, 'api/model/CoreSymbol/views/create.yaml', (v) => { v.allOf[1].required.push('symbolGroup'); }));
    expect(summary(r)).toEqual({ 'POST /api/v1/core/symbols': { request: 'breaking' } });
    const r2 = await run(base, edit(base, 'api/model/CoreSymbol/views/audit.yaml', (v) => { v.allOf[1].required.push('name'); }));
    expect(summary(r2)).toEqual({ 'GET /api/v1/core/symbols/{}/audit': { response: 'non-breaking' } });
  });

  it('TC-E38-06 change a field type in the entity: breaking everywhere it is not excluded', async () => {
    const base = tenViewFiles();
    const r = await run(base, edit(base, ENTITY_FILE, (v) => { v.properties.volumeDigits = { type: 'string', maxLength: 4 }; }));
    for (const e of r.endpoints) expect(e.worst).toBe('breaking');
    const reached = changedEndpoints(r);
    // views excluding volumeDigits (summary, lookup, option, audit, export, import) do not change
    for (const ep of ['GET /api/v1/core/symbols', 'GET /api/v1/core/symbols/lookup', 'GET /api/v1/core/symbols/options', 'GET /api/v1/core/symbols/{}/audit', 'GET /api/v1/core/symbols/export', 'POST /api/v1/core/symbols/import']) expect(reached).not.toContain(ep);
    expect(reached).toContain('PATCH /api/v1/core/symbols/{}/pricing');
    measure(E, 'TC-06 breaking endpoints', reached);
  });

  it('TC-E38-07 override in one endpoint changes exactly one endpoint', async () => {
    const base = tenViewFiles();
    const op = 'api/paths/v1/core/symbols/putApiV1CoreSymbol.yaml';
    const r = await run(base, edit(base, op, (v) => {
      const s = v.requestBody.content['application/json'].schema;
      v.requestBody.content['application/json'].schema = { allOf: [s, { properties: { priceDigits: { maximum: 4 } } }] };
    }));
    expect(summary(r)).toEqual({ 'PUT /api/v1/core/symbols/{}': { request: 'breaking' } });
    expect(r.endpoints[0]!.via).toEqual([[op]]);
  });

  it('TC-E38-08 deprecate then remove a field: two-step classification; excluding views unaffected', async () => {
    const base = tenViewFiles();
    const step1 = edit(base, ENTITY_FILE, (v) => { v.properties.quoteAsset.deprecated = true; });
    const r1 = await run(base, step1);
    for (const e of r1.endpoints) expect(e.worst).toBe('annotation');
    const reached1 = changedEndpoints(r1);
    expect(reached1).not.toContain('GET /api/v1/core/symbols'); // summary excludes it
    let step2 = edit(step1, ENTITY_FILE, (v) => { delete v.properties.quoteAsset; });
    for (const p of VIEW_FILES) step2 = edit(step2, p, (v) => {
      const o = v.allOf[1];
      if (!o) return;
      if (o.required) o.required = o.required.filter((x: string) => x !== 'quoteAsset');
      if (o.properties) delete o.properties.quoteAsset;
    });
    const r2 = await run(step1, step2);
    const s2 = summary(r2);
    expect(s2['GET /api/v1/core/symbols/{}']).toEqual({ response: 'breaking' }); // read required it
    expect(s2['POST /api/v1/core/symbols']!.request).toBe('non-breaking'); // removal of a request property
    expect(changedEndpoints(r2)).toEqual(reached1);
    measure(E, 'TC-08', { step1: summary(r1), step2: s2 });
    note(E, 'TC-08: deprecation classifies as annotation on exactly the endpoints that later see the removal; the removal is breaking for responses that required the field and non-breaking for requests (v1.8 classifier rule: removing a request property). Views that excluded the field are unaffected in both steps, but their `quoteAsset: false` exclusion must be removed in the same change (a dangling exclusion; proposed ME-007 extension).');
  });

  it('TC-E38-09 change to an embedded related view propagates with the chain shown', async () => {
    const base = entityTreeFiles();
    const r = await run(base, edit(base, 'api/model/Schedule/views/summary.yaml', (v) => { v.allOf[1].properties.name = { maxLength: 32 }; }));
    const s = summary(r);
    expect(Object.keys(s).sort()).toEqual(['GET /api/v1/core/symbols/{}', 'GET /api/v1/schedules', 'POST /api/v1/core/symbols', 'PUT /api/v1/core/symbols/{}']);
    const get = r.endpoints.find((e) => e.endpoint === 'GET /api/v1/core/symbols/{}')!;
    expect(get.via).toEqual([['api/model/Schedule/views/summary.yaml', 'api/model/CoreSymbol/views/read.yaml', 'api/paths/v1/core/symbols/getApiV1CoreSymbol.yaml']]);
    expect(get.changes.map((c) => c.identityPath)).toEqual(['GET /api/v1/core/symbols/{}/responses/200/content/application~1json/schema/properties/schedule/properties/name/maxLength']);
    measure(E, 'TC-09 chains', r.endpoints.map((e) => ({ endpoint: e.endpoint, via: e.via })));
    note(E, 'KILL-CRITERION (E-38: per-endpoint classification cannot be computed reliably from the resolved bodies): not met. Every case TC-01 to TC-09 is classified per endpoint and per position from the normalized bodies with the v1.8 classifier unchanged; reference chains name the entity or view file and every view on the way to the operation.');
  });
});
