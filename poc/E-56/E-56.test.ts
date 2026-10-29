import { describe, it, expect } from 'vitest';
import { measure, note } from '../lib.ts';
import { baseState, edit, editInPlace, F, K, rng, textOf } from './fixture.ts';
import { cloneState, type TreeState } from '../../src/change/state.ts';
import {
  breakingEndpoints, comparableOperation, operationsOf, proveUnchanged, resolvedDiff, resolvedOf, treeOf, versionAuto, versionEndpoint, versionedPath,
} from '../../src/entity/version.ts';
import { bundleTree } from '../../src/bundle/bundle.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib.ts';

const X = 'E-56';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** The tree after a version run must load without findings. */
async function loads(s: TreeState): Promise<string[]> {
  return (await treeOf(s)).findings.map((f) => `${f.rule} ${f.location.file}`);
}

/** Resolved v2 endpoint of the result vs the head's resolved v1 endpoint: the differences besides routing and links. */
async function fidelity(head: TreeState, res: TreeState, fromKey: string, toKey: string) {
  const [h, r] = await Promise.all([resolvedOf(head), resolvedOf(res)]);
  const strip = (v: unknown) => { const o = comparableOperation(v) as Any; delete o.operationId; return o; };
  return resolvedDiff(strip(h.get(fromKey)!.value), strip(r.get(toKey)!.value));
}

const removeReq = (field: string) => (v: Any) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== field); };

describe('E-56 breaking changes as v<n+1> endpoints', () => {
  it('TC-E56-01 every breaking change kind gives CC-006 with the exact version command', async () => {
    const T = await baseState();
    const cases: [string, TreeState, string[]][] = [
      ['request field required', edit(T, F.create, (v) => { v.allOf[1].required.push('symbolGroup'); }), [K.post]],
      ['type change', edit(T, F.core, (v) => { v.properties.volumeDigits = { type: 'string', maxLength: 4 }; }), [K.get, K.post, K.put]],
      ['enum value removed', edit(T, F.groupEnum, (v) => { v.enum = ['fx', 'crypto']; }), [K.post, K.put]],
      ['response field removed', edit(edit(T, F.core, (v) => { delete v.properties.quoteAsset; }), F.read, removeReq('quoteAsset')), [K.get, K.post, K.put]],
      ['status removed', edit(T, F.get, (v) => { delete v.responses['404']; }), [K.get]],
      ['parameter required', edit(T, F.list, (v) => { v.parameters[0].required = true; }), [K.list]],
      ['path changed', edit(edit(T, F.del, () => null), 'paths/v1/core/symbols/deleteApiV1CoreSymbolX.yaml', () => ({ ...(T.files.get(F.del)!.value as object), 'x-aspec-route': 'DELETE /api/v1/core/symbol/{symbol_id}' })), [K.del]],
      ['endpoint removed', edit(T, F.del, () => null), [K.del]],
    ];
    const rows: Record<string, unknown> = {};
    for (const [name, H, expected] of cases) {
      const b = await breakingEndpoints(T, H);
      const keys = b.map((x) => x.key);
      for (const k of expected) expect(keys, name).toContain(k);
      for (const x of b) {
        expect(x.command, name).toMatch(/^aspec version [a-zA-Z0-9]+/);
        expect(x.command).toContain(x.operationId!);
      }
      rows[name] = b.map((x) => x.command);
    }
    measure(X, 'TC-E56-01 commands per breaking kind', rows);
  });

  it('TC-E56-02 version GET /api/v1/core/symbols/{symbol_id}: copy with route, operationId, examples, _schemas; links both ways', async () => {
    const T0 = await baseState();
    // give the endpoint an _examples file and a folder-local schema to show both are copied
    const T = edit(edit(edit(T0, 'paths/v1/core/symbols/_examples/getApiV1CoreSymbol.yaml', () => ({ '200': { eurusd: { value: { id: 1, name: 'EURUSD' } } } })),
      'paths/v1/core/symbols/_schemas/SymbolHeaders.yaml', () => ({ type: 'string', maxLength: 32 })),
      F.get, (v) => {
        v.responses['200'].content['application/json'].examples = { eurusd: { $ref: './_examples/getApiV1CoreSymbol.yaml#/200/eurusd' } };
        v.responses['200'].headers = { 'X-Symbol': { schema: { $ref: './_schemas/SymbolHeaders.yaml' } } };
      });
    expect(await loads(T)).toEqual([]);
    const r = await versionEndpoint(T, K.get, { baseline: T });
    expect(r.ok).toBe(true);
    const e = r.endpoints[0]!;
    expect(e).toMatchObject({ to: 'GET /api/v2/core/symbols/{symbol_id}', toOperationId: 'getApiV2CoreSymbol', file: 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml' });
    expect(e.copied.sort()).toEqual(['paths/v2/core/symbols/_examples/getApiV2CoreSymbol.yaml', 'paths/v2/core/symbols/_schemas/SymbolHeadersV2.yaml']);
    const v2 = r.state.files.get(e.file)!.value as Any;
    expect(v2['x-aspec-route']).toBe('GET /api/v2/core/symbols/{symbol_id}');
    expect(v2['x-aspec-supersedes']).toBe('getApiV1CoreSymbol');
    expect(v2.responses['200'].content['application/json'].examples.eurusd.$ref).toBe('./_examples/getApiV2CoreSymbol.yaml#/200/eurusd');
    expect(v2.responses['200'].content['application/json'].schema.$ref).toBe('../../../../model/CoreSymbol/views/read.yaml');
    const v1 = r.state.files.get(F.get)!.value as Any;
    expect(v1.deprecated).toBe(true);
    expect(v1['x-aspec-superseded-by']).toBe('getApiV2CoreSymbol');
    expect(await loads(r.state)).toEqual([]);
    expect(r.proof!.ok).toBe(true);
    // the copy resolves exactly like the old endpoint (no edits on the branch)
    expect(await fidelity(T, r.state, K.get, 'GET /api/v2/core/symbols/{symbol_id}')).toEqual([]);
  });

  it('TC-E56-03 the five view-expressible rows: entity stays non-breaking, views/v2 created, v1 pinned, equality proof', async () => {
    const T = await baseState();
    const rows: [string, TreeState][] = [
      ['remove a field', edit(edit(edit(T, F.core, (v) => { delete v.properties.quoteAsset; }), F.read, removeReq('quoteAsset')), F.create, removeReq('quoteAsset'))],
      ['make a field required', edit(T, F.create, (v) => { v.allOf[1].required.push('symbolGroup'); })],
      ['add a required field', edit(edit(T, F.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; }), F.create, (v) => { v.allOf[1].required.push('description'); })],
      ['tighten a constraint', edit(T, F.core, (v) => { v.properties.name.maxLength = 32; })],
      ['loosen a constraint', edit(T, F.core, (v) => { v.properties.baseAsset.maxLength = 128; })],
    ];
    const out: Record<string, unknown> = {};
    for (const [name, H] of rows) {
      const r = await versionAuto(T, H);
      expect(r.ok, `${name}: ${JSON.stringify(r.findings)}`).toBe(true);
      expect(r.endpoints.length, name).toBeGreaterThan(0);
      expect(Object.keys(r.forks), name).toEqual([]);
      expect(r.views.every((v) => v.includes('/views/v2/')), name).toBe(true);
      expect(r.views.length, name).toBeGreaterThan(0);
      // equality proof: every baseline endpoint resolves as before (apart from added optional entity fields)
      expect(r.proof!.ok, name).toBe(true);
      expect(r.proof!.endpoints).toBe(10);
      // the entity is non-breaking: no baseline endpoint has a breaking change any more
      expect((await breakingEndpoints(T, r.state)).filter((b) => !b.removed), name).toEqual([]);
      expect(await loads(r.state), name).toEqual([]);
      // the v2 endpoints carry the branch's change
      for (const e of r.endpoints) {
        const d = await fidelity(H, r.state, e.from, e.to);
        // removed fields become explicit exclusions in the v2 views (EMD row 1); nothing else differs
        expect(d.filter((x) => !(x.after === false && x.before === undefined)), `${name} ${e.to}`).toEqual([]);
      }
      if (name === 'loosen a constraint') expect(r.pins.length).toBeGreaterThan(0);
      out[name] = { endpoints: r.endpoints.map((e) => e.to), views: r.views, pins: r.pins.length, exclusions: r.exclusions.length, restored: r.restored };
    }
    measure(X, 'TC-E56-03 rows', out);
    note(X, 'Equality proof (step 5) as implemented: every baseline endpoint resolves as before, except properties added for new entity fields and annotation keywords. EMD says "exactly as before"; that is impossible for row 3 (add a required field) because an optional entity field reaches every v1 view that does not exclude it (EMD §3.3), and a `false` pin would change resolution too. The EMD should say which differences CC-007 allows.');
  });

  it('TC-E56-04 type change and field rename need --fork-entity; model/v2/CoreSymbol created; v1 unchanged', async () => {
    const T = await baseState();
    const typeChange = edit(T, F.core, (v) => { v.properties.volumeDigits = { type: 'string', pattern: '^[0-9]+$' }; });
    const rename = edit(edit(edit(T, F.core, (v) => {
      const p = v.properties; const n: Any = {};
      for (const [k, x] of Object.entries(p)) n[k === 'baseAsset' ? 'baseCurrency' : k] = x;
      v.properties = n;
    }), F.read, (v) => { v.allOf[1].required = v.allOf[1].required.map((x: string) => x === 'baseAsset' ? 'baseCurrency' : x); }),
    F.create, (v) => { v.allOf[1].required = v.allOf[1].required.map((x: string) => x === 'baseAsset' ? 'baseCurrency' : x); });
    const summ: Record<string, unknown> = {};
    for (const [name, H] of [['type change', typeChange], ['rename', rename]] as const) {
      const no = await versionAuto(T, H);
      expect(no.ok).toBe(false);
      const f = no.findings.find((x) => x.code === 'fork-required')!;
      expect(f.hint).toContain('--fork-entity CoreSymbol');
      const r = await versionAuto(T, H, { forkEntity: true });
      expect(r.ok, JSON.stringify(r.findings)).toBe(true);
      expect(r.forks.CoreSymbol).toBe('model/v2/CoreSymbol/CoreSymbol.yaml');
      const fk = [...r.state.files.keys()].filter((k) => k.startsWith('model/v2/CoreSymbol/')).sort();
      expect(fk).toEqual(['model/v2/CoreSymbol/CoreSymbol.yaml', 'model/v2/CoreSymbol/examples.yaml', 'model/v2/CoreSymbol/views/create.yaml', 'model/v2/CoreSymbol/views/read.yaml', 'model/v2/CoreSymbol/views/summary.yaml', 'model/v2/CoreSymbol/views/update.yaml']);
      // relations are copied with it (x-aspec-relation on scheduleId), the embedded Schedule view is re-relativized
      const fe = r.state.files.get('model/v2/CoreSymbol/CoreSymbol.yaml')!.value as Any;
      expect(fe.properties.scheduleId['x-aspec-relation']).toBe('Schedule');
      expect(fe.properties.symbolGroup.$ref).toBe('../../../shared/enums/SymbolGroupKind.yaml');
      expect((r.state.files.get('model/v2/CoreSymbol/views/read.yaml')!.value as Any).allOf[1].properties.schedule.$ref).toBe('../../../Schedule/views/summary.yaml');
      // v1 entity and views are back to the baseline
      for (const f of [F.core, F.read, F.create, F.summary, F.update]) expect(textOf(r.state, f), f).toBe(textOf(T, f));
      // v2 endpoints reference the fork
      for (const e of r.endpoints) expect(JSON.stringify(r.state.files.get(e.file)!.value)).toContain('model/v2/CoreSymbol/views/');
      expect(r.proof!.ok).toBe(true);
      expect(await loads(r.state)).toEqual([]);
      summ[name] = { endpoints: r.endpoints.map((e) => e.to), forkFiles: fk.length };
    }
    measure(X, 'TC-E56-04 forks', summ);
    note(X, 'Fork naming: model/v2/CoreSymbol/views/read.yaml and model/CoreSymbol/views/v2/read.yaml both become component CoreSymbolV2Read. A tree that first got views/v2 for an entity (view-expressible change) and later forks the same entity into v2 has a TR-013 name clash; the fork must then take the next free number or the view folders must be named differently.');
  });

  it('TC-E56-05 a breaking change reaching 30 v1 endpoints through one view: per endpoint vs --resource', async () => {
    const T0 = await baseState();
    const T = cloneState(T0);
    // 9 more resources with 3 endpoints each that use the CoreSymbol read view: 3 + 27 = 30 endpoints see it
    for (let i = 1; i <= 9; i++) {
      const dir = `paths/v1/desk${i}/symbols`;
      const json = (ref: string) => ({ 'application/json': { schema: { $ref: ref } } });
      const read = '../../../../model/CoreSymbol/views/read.yaml';
      const pid = { name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
      editInPlace(T, `${dir}/getApiV1Desk${i}Symbols.yaml`, () => ({ 'x-aspec-route': `GET /api/v1/desk${i}/symbols`, responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'array', items: { $ref: read } } } } } } }));
      editInPlace(T, `${dir}/getApiV1Desk${i}Symbol.yaml`, () => ({ 'x-aspec-route': `GET /api/v1/desk${i}/symbols/{symbol_id}`, parameters: [pid], responses: { '200': { description: 'ok', content: json(read) } } }));
      editInPlace(T, `${dir}/deleteApiV1Desk${i}Symbol.yaml`, () => ({ 'x-aspec-route': `DELETE /api/v1/desk${i}/symbols/{symbol_id}`, parameters: [pid], responses: { '204': { description: 'ok' } } }));
      editInPlace(T, `${dir}/putApiV1Desk${i}Symbol.yaml`, () => ({ 'x-aspec-route': `PUT /api/v1/desk${i}/symbols/{symbol_id}`, parameters: [pid], requestBody: { content: json('../../../../model/CoreSymbol/views/update.yaml') }, responses: { '200': { description: 'ok', content: json(read) } } }));
    }
    expect(await loads(T)).toEqual([]);
    // breaking through the read view only: `baseAsset` is no longer required in the response
    const H = edit(T, F.read, (v) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'baseAsset'); });
    const b = await breakingEndpoints(T, H);
    expect(b.length).toBe(30);
    const per = await versionAuto(T, H);
    expect(per.ok).toBe(true);
    expect(per.endpoints.length).toBe(30);
    const res = await versionAuto(T, H, { resource: true });
    expect(res.ok).toBe(true);
    expect(res.proof!.ok && per.proof!.ok).toBe(true);
    measure(X, 'TC-E56-05 counts', { breakingEndpoints: b.length, perEndpointCopies: per.endpoints.length, perResourceCopies: res.endpoints.length, viewsCreated: per.views.length });
    expect(res.endpoints.length).toBe(5 + 9 * 4);
  });

  it('TC-E56-06 path without version segment, path already at v2, --to v3', async () => {
    const T = edit(await baseState(), 'paths/health/getApiHealth.yaml', () => ({ 'x-aspec-route': 'GET /api/health', responses: { '200': { description: 'ok' } } }));
    const r1 = await versionEndpoint(T, 'GET /api/health', { baseline: T });
    expect(r1.ok).toBe(false);
    expect(r1.findings[0]).toMatchObject({ code: 'no-version-segment' });
    expect(r1.findings[0]!.hint).toContain('change.unversionedPrefix');
    const r1b = await versionEndpoint(T, 'GET /api/health', { baseline: T, unversionedPrefix: '/api' });
    expect(r1b.ok).toBe(true);
    expect(r1b.endpoints[0]!.to).toBe('GET /api/v2/health');
    const r2 = await versionEndpoint(T, K.get, { baseline: T });
    const r3 = await versionEndpoint(r2.state, 'GET /api/v2/core/symbols/{symbol_id}', { baseline: r2.state });
    expect(r3.endpoints[0]!.to).toBe('GET /api/v3/core/symbols/{symbol_id}');
    expect(r3.endpoints[0]!.toOperationId).toBe('getApiV3CoreSymbol');
    const r4 = await versionEndpoint(T, K.get, { baseline: T, to: 3 });
    expect(r4.endpoints[0]!.to).toBe('GET /api/v3/core/symbols/{symbol_id}');
    expect(versionedPath('/api/v1/x', { to: 3 })).toMatchObject({ path: '/api/v3/x', from: 1, to: 3 });
  });

  it('TC-E56-07 unreleased v2 endpoint: strict target baseline gives v3, release baseline allows the change in place', async () => {
    const release = await baseState();
    // an earlier ticket created v2 of GET (target has it, the last release does not)
    const target = (await versionEndpoint(edit(release, F.core, (v) => { v.properties.name.maxLength = 32; }), K.get, { baseline: release })).state;
    const v2 = 'GET /api/v2/core/symbols/{symbol_id}';
    expect(operationsOf(target).has(v2)).toBe(true);
    // this ticket removes `symbolGroup` from the v2 read view (breaking for v2)
    const H = edit(target, 'model/CoreSymbol/views/v2/read.yaml', (v) => { v.allOf[1].properties.symbolGroup = false; v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'symbolGroup'); });
    const strict = await breakingEndpoints(target, H);
    expect(strict.map((x) => x.key)).toEqual([v2]);
    const sv = await versionAuto(target, H);
    expect(sv.ok).toBe(true);
    expect(sv.endpoints.map((e) => e.to)).toEqual(['GET /api/v3/core/symbols/{symbol_id}']);
    const rel = await breakingEndpoints(release, H);
    expect(rel.map((x) => x.key)).not.toContain(v2);
    measure(X, 'TC-E56-07', { strictCopies: sv.endpoints.length, releaseBaselineBreaking: rel.map((x) => x.key) });
    note(X, 'Baseline: with change.baseline: target an endpoint created by an earlier ticket and not yet released already needs v3 for the next breaking change (TC-07). The release baseline allows the in-place change; it needs a release tag lookup in CC-006/CC-007 and in rebase case C5.');
  });

  it('TC-E56-08 removal of a deprecated endpoint with a successor is allowed; without one it is CC-006', async () => {
    const T0 = await baseState();
    const T = (await versionEndpoint(T0, K.get, { baseline: T0 })).state;
    const H = edit(T, F.get, () => null);
    const b = await breakingEndpoints(T, H);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ key: K.get, removed: true, removalAllowed: true });
    expect(b[0]!.command).toContain('Aspec-Ticket');
    const H2 = edit(T, F.del, () => null);
    const b2 = await breakingEndpoints(T, H2);
    expect(b2[0]).toMatchObject({ key: K.del, removed: true, removalAllowed: false });
    expect(b2[0]!.command).toContain('aspec version deleteApiV1CoreSymbol');
  });

  it('TC-E56-09 non-breaking changes give no CC-006 and no copies', async () => {
    const T = await baseState();
    const H = edit(edit(edit(T, F.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; }), F.get, (v) => { v.summary = 'Get one core symbol'; }),
      'paths/v1/core/symbols/stats/getApiV1CoreSymbolsStats.yaml', () => ({ 'x-aspec-route': 'GET /api/v1/core/symbols/stats', responses: { '200': { description: 'ok' } } }));
    expect(await breakingEndpoints(T, H)).toEqual([]);
    const r = await versionAuto(T, H, { equality: true });
    expect(r.endpoints).toEqual([]);
    expect(r.views).toEqual([]);
  });

  it('TC-E56-10 classifier false negatives are caught by the CC-007 equality proof', async () => {
    const T = await baseState();
    const cases: [string, TreeState][] = [
      ['dependentRequired', edit(T, F.create, (v) => { v.allOf[1].dependentRequired = { baseAsset: ['quoteAsset', 'symbolGroup'] }; })],
      ['unevaluatedProperties', edit(T, F.update, (v) => { v.allOf[1].unevaluatedProperties = false; v.allOf[1].properties.name = {}; })],
      ['type array member', edit(T, F.core, (v) => { v.properties.volumeDigits.type = ['integer', 'null']; })],
      ['pattern', edit(T, F.core, (v) => { v.properties.baseAsset.pattern = '^[A-Z]{3,8}$'; })],
      ['response property excluded with false', edit(T, F.read, (v) => { v.allOf[1].properties.scheduleId = false; })],
    ];
    const rows: Record<string, unknown> = {};
    let missed = 0;
    for (const [name, H] of cases) {
      const b = await breakingEndpoints(T, H);
      const p = await proveUnchanged(T, H);
      expect(p.ok, name).toBe(false);
      const caughtOnlyByProof = p.failed.filter((k) => !b.some((x) => x.key === k));
      missed += caughtOnlyByProof.length;
      const r = await versionAuto(T, H, { equality: true });
      expect(r.ok, `${name} ${JSON.stringify(r.findings)}`).toBe(true);
      expect(r.proof!.ok, name).toBe(true);
      rows[name] = { classifierBreaking: b.map((x) => x.key), proofFailed: p.failed, caughtOnlyByProof, versioned: r.endpoints.map((e) => e.to) };
    }
    measure(X, 'TC-E56-10 cases', rows);
    measure(X, 'TC-E56-10 endpoints the classifier missed', missed);
    note(X, `TC-E56-10: ${missed} endpoint change(s) across the four fixtures were classified non-breaking (or not at all) by the classifier but failed the equality proof; \`version --auto --equality\` versions them too. CC-007 as written ("does not resolve to the same bodies") also fires for non-breaking changes that are not additions (a loosened request constraint), so it effectively makes every non-additive change to an existing endpoint a version bump; the EMD should state that or restrict CC-007 to versioned endpoints.`);
  });

  it('TC-E56-11 generated TS and Java packages after a v2: v1 types unchanged, v2 types added', async () => {
    const T = await baseState();
    const H = edit(edit(T, F.core, (v) => { delete v.properties.quoteAsset; }), F.read, removeReq('quoteAsset'));
    const r = await versionAuto(T, H);
    expect(r.ok).toBe(true);
    // the normalized type surface (render bundle components)
    const [gb, gr] = await Promise.all([bundleTree(await treeOf(T), { allof: 'merge', skipCheck: true }), bundleTree(await treeOf(r.state), { allof: 'merge', skipCheck: true })]);
    const sb = (gb.doc!.components as Any).schemas, sr = (gr.doc!.components as Any).schemas;
    const changedV1 = Object.keys(sb).filter((n) => JSON.stringify(sb[n]) !== JSON.stringify(sr[n]));
    const added = Object.keys(sr).filter((n) => !(n in sb));
    expect(changedV1).toEqual([]);
    expect(added.sort()).toEqual(['CoreSymbolV2Create', 'CoreSymbolV2Read', 'CoreSymbolV2Update']);
    // track N's generators on the generator output (allOf kept, views annotated)
    const { generateTs } = await import('../../src/codegen/ts.ts');
    const { generateJava } = await import('../../src/codegen/java.ts');
    const [kb, kr] = await Promise.all([bundleTree(await treeOf(T), { allof: 'keep', skipCheck: true }), bundleTree(await treeOf(r.state), { allof: 'keep', skipCheck: true })]);
    const tsB = generateTs(kb.doc as Any), tsR = generateTs(kr.doc as Any);
    const jB = generateJava(kb.doc as Any), jR = generateJava(kr.doc as Any);
    const shape = (p: { shapes: Map<string, unknown> }, n: string) => JSON.stringify(p.shapes.get(n));
    const tsChanged = [...tsB.shapes.keys()].filter((n) => shape(tsB, n) !== shape(tsR, n));
    const tsAdded = [...tsR.shapes.keys()].filter((n) => !tsB.shapes.has(n));
    const javaModel = (o: { files: Record<string, string> }) => Object.fromEntries(Object.entries(o.files).filter(([f]) => f.includes('/model/')));
    const jmB = javaModel(jB), jmR = javaModel(jR);
    const javaChanged = Object.keys(jmB).filter((f) => jmB[f] !== jmR[f]);
    const javaAdded = Object.keys(jmR).filter((f) => !(f in jmB));
    measure(X, 'TC-E56-11', { changedV1Components: changedV1, addedComponents: added, tsTypesChanged: tsChanged, tsTypesAdded: tsAdded, javaModelFilesChanged: javaChanged, javaModelFilesAdded: javaAdded });
    expect(tsChanged).toEqual([]);
    expect(tsAdded.length).toBeGreaterThan(0);
    expect(javaAdded.length).toBeGreaterThan(0);
    note(X, `TC-E56-11: after versioning (quoteAsset removed for v2), the TS package keeps every v1 type shape (${tsChanged.length} changed, ${tsAdded.length} added) and the Java model gets ${javaAdded.length} new file(s); ${javaChanged.length} existing Java model file(s) changed${javaChanged.length ? ` (${javaChanged.join(', ')}: the shared accessor interface or mapper of the entity now covers the v2 views)` : ''}. Java compilation of the result is covered by E-48.`);
  });

  it('TC-E56-12 version growth: 50 tickets with a realistic mix, strict vs release baseline', async () => {
    const kinds = ['optional-field', 'description', 'new-endpoint', 'optional-field', 'description', 'remove-field', 'tighten', 'require', 'loosen', 'type-change'] as const;
    async function simulate(mode: 'target' | 'release') {
      const next = rng(56);
      let main = await baseState();
      let release = main;
      const stats = { tickets: 0, ticketsWithCopies: 0, versioned: 0, forks: 0, views: 0, frozen: 0, failed: 0, maxVersion: 1, failures: [] as string[] };
      for (let i = 0; i < 50; i++) {
        await new Promise((res) => setTimeout(res, 5)); // let the worker report progress (long synchronous stretches)
        const kind = kinds[Math.floor(next() * kinds.length)]!;
        // tickets edit the newest definition: the newest fork of CoreSymbol and its newest create view
        const forkN = Math.max(1, ...[...main.files.keys()].map((k) => Number(/^model\/v(\d+)\/CoreSymbol\/CoreSymbol\.yaml$/.exec(k)?.[1] ?? 1)));
        const dir = forkN > 1 ? `model/v${forkN}/CoreSymbol` : 'model/CoreSymbol';
        const core = `${dir}/CoreSymbol.yaml`;
        const createN = Math.max(1, ...[...main.files.keys()].map((k) => k.startsWith(`${dir}/views/v`) && k.endsWith('/create.yaml') ? Number(/views\/v(\d+)\//.exec(k)![1]) : 1));
        const create = createN > 1 ? `${dir}/views/v${createN}/create.yaml` : `${dir}/views/create.yaml`;
        const fields = Object.keys((main.files.get(core)!.value as Any).properties).filter((f) => !['id', 'updatedAt', 'scheduleId', 'symbolGroup'].includes(f));
        const f = fields[Math.floor(next() * fields.length)]!;
        let H = main;
        if (kind === 'optional-field') H = edit(main, core, (v) => { v.properties[`extra${i}`] = { type: 'string', maxLength: 64 }; });
        else if (kind === 'description') H = edit(main, core, (v) => { v.properties[f].description = `ticket ${i}`; });
        else if (kind === 'new-endpoint') H = edit(main, `paths/v1/extra/e${i}/getApiV1ExtraE${i}.yaml`, () => ({ 'x-aspec-route': `GET /api/v1/extra/e${i}`, responses: { '200': { description: 'ok' } } }));
        else if (kind === 'remove-field') {
          H = edit(main, core, (v) => { delete v.properties[f]; });
          for (const vf of [...H.files.keys()].filter((k) => k.startsWith(`${dir}/views/`))) editInPlace(H, vf, (v) => { const o = v.allOf?.[1]; if (o?.required) { o.required = o.required.filter((x: string) => x !== f); if (!o.required.length) delete o.required; } if (o?.properties && o.properties[f] && o.properties[f] !== false) delete o.properties[f]; });
        } else if (kind === 'tighten') H = edit(main, core, (v) => { const p = v.properties[f]; if (typeof p.maxLength === 'number') p.maxLength = Math.max(1, p.maxLength - 8); else if (typeof p.maximum === 'number') p.maximum = Math.max(1, p.maximum - 2); else p.maxLength = 32; });
        else if (kind === 'loosen') H = edit(main, core, (v) => { const p = v.properties[f]; if (typeof p.maxLength === 'number') p.maxLength += 64; else if (typeof p.maximum === 'number') p.maximum += 10; });
        else if (kind === 'require') H = edit(main, create, (v) => { if (!v.allOf[1].required.includes(f)) v.allOf[1].required.push(f); });
        else H = edit(main, core, (v) => { v.properties[f] = { type: 'boolean' }; });
        const r = await versionAuto(mode === 'target' ? main : release, H, { forkEntity: true, target: main });
        stats.tickets++;
        if (!r.ok) { stats.failed++; stats.failures.push(`${i} ${kind} ${f}: ${r.findings.map((x) => `${x.code} ${x.detail}`).join('; ')}`); continue; }
        stats.versioned += r.endpoints.length;
        if (r.endpoints.length) stats.ticketsWithCopies++;
        stats.forks += Object.keys(r.forks).length;
        stats.views += r.views.length;
        stats.frozen += r.frozen.length;
        for (const e of r.endpoints) stats.maxVersion = Math.max(stats.maxVersion, Number(/\/v(\d+)\//.exec(e.to)?.[1] ?? 1));
        main = r.state;
        if (mode === 'release' && i % 10 === 9) release = main;
      }
      const ops = [...operationsOf(main).keys()];
      return { ...stats, endpointsAtEnd: ops.length, v2plus: ops.filter((k) => /\/v[2-9]\d*\//.test(k)).length };
    }
    const strict = await simulate('target');
    const rel = await simulate('release');
    measure(X, 'TC-E56-12 strict target baseline', strict);
    measure(X, 'TC-E56-12 release baseline (release every 10 tickets)', rel);
    expect(strict.tickets).toBe(50);
    note(X, `TC-E56-12: 50 tickets (mix: 50% non-breaking, 40% view-expressible breaking, 10% type changes) on the entity fixture: strict baseline produced ${strict.versioned} versioned endpoints, ${strict.forks} forks, ${strict.views} views, highest version v${strict.maxVersion}, ${strict.frozen} freezes of endpoints that already had a successor, ${strict.failed} failed tickets; release baseline (release every 10 tickets): ${rel.versioned} versioned endpoints, highest v${rel.maxVersion}.`);
    note(X, `KILL-CRITERION (E-56): not met. The equality proof is exact for every v1 endpoint in TC-03/04/05/10 (0 baseline endpoints with a disallowed difference after \`version\`), and the automatic split produced no v1 change. Version sprawl (second risk): under the strict target baseline ${strict.ticketsWithCopies} of 50 tickets created v<n+1> copies (${strict.versioned} endpoints, up to v${strict.maxVersion} for the hot entity's endpoints); with a release every 10 tickets ${rel.ticketsWithCopies} tickets did (${rel.versioned} endpoints, up to v${rel.maxVersion}). Not "most tickets", but a hot resource climbs one major version per breaking ticket under the strict baseline, which argues for the release baseline (EMD §13.10 item 1).`);
    note(X, 'Gap found by TC-E56-12: the EMD does not say what happens to a deprecated v1 endpoint when a later ticket changes the entity again. version.ts freezes it: an endpoint that already has a successor is set back to the baseline (restored views, v1 pins) and only its successor gets the next version. Without that rule every later breaking ticket would try to create v2 again (target exists, C3).');
  }, 900_000);
});
