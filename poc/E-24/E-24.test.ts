/**
 * E-24 — Sync matching and placement pinning (POC-E24; HLD §3.3, DD §6.13.8–§6.13.9; M-60, M-61). Track D3.
 * Scenarios run in temporary git repositories with the base store stub.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { renameSync } from 'node:fs';
import { MemoryStore, FsStore } from '../../src/store/store.ts';
import { splitPlanner } from '../../src/split/split.ts';
import { checkStore } from '../../src/merge/check.ts';
import { matchSides, Side, applyPlacementMigration, type SyncResult } from '../../src/split/sync/index.ts';
import { readCorpus, availableCorpus } from '../../test/corpus/corpus.ts';
import { makeRepo, closeStubs, local, type Repo } from './harness.ts';
import { upstreamDoc, yamlOf, type Doc } from './fixture.ts';
import { measure, note } from '../lib.ts';
import { parse as parseYaml, stringify } from 'yaml';

const E = 'E-24';
const T = 120_000;
const repos: Repo[] = [];
afterAll(async () => { for (const r of repos) await r.close(); await closeStubs(); });

async function repo(doc: Doc = upstreamDoc(), o: Parameters<typeof makeRepo>[1] = {}): Promise<Repo> { const r = await makeRepo(doc, o); repos.push(r); return r; }
const ref = (n: string) => ({ $ref: `#/components/schemas/${n}` });
const byOf = (r: SyncResult, side: 'tb' | 'bo', from: string) => r.detail![side].by.get(from);
const opBy = (r: SyncResult, side: 'tb' | 'bo', op: string) => r.detail![side].opBy.get(op);
const wrongMatches: string[] = [];

async function splitSide(label: string, d: Doc): Promise<Side> {
  const r = await splitPlanner({ store: new MemoryStore({ 'in/openapi.yaml': yamlOf(d) }), entry: 'in/openapi.yaml' }, { root: 'api', asOf: '2000-01-01', dropUnused: true, manifest: { name: 'orders-api' } as never });
  return Side.fromSplit(label, 'api', r);
}

/** "move --name" of an operation folder (no cascade: file names stay). */
function moveOperation(rp: Repo, from: string, to: string): void {
  renameSync(rp.sb.path(`api/operations/${from}`), rp.sb.path(`api/operations/${to}`));
}

describe('E-24 sync matching and placement pinning', () => {
  it('TC-E24-01 upstream-only change in one operation: all entities matched exactly; change applied', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.paths['/orders/{id}'].get.summary = 'Get one order';
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(r.ambiguities).toEqual([]);
    const inexact = ['similarity', 'position', 'fingerprint'];
    for (const m of [r.detail!.tb, r.detail!.bo]) for (const b of m.by.values()) expect(inexact).not.toContain(b);
    expect(r.detail!.tb.files.size).toBe(r.detail!.bo.files.size);
    expect(r.files.updated).toEqual(['api/operations/getOrder/operation.yaml']);
    expect(rp.read('api/operations/getOrder/operation.yaml')).toContain('summary: Get one order');
    expect(r.gate?.ok).toBe(true);
    expect(rp.record().base?.sha256).toBe(r.newBase?.sha256);
    note(E, 'Matching B↔T0 uses the upstream component identity (from split\'s planned `copy`/`relocation` changes) before file names: file-name matching alone cannot pair a shared file with local copies, so placement changes are detected per component. DD §6.13.9 should name this stage.');
    note(E, `Timings (fixture, ${r.detail!.bo.files.size} files): ${JSON.stringify(Object.fromEntries(Object.entries(r.timings).map(([k, v]) => [k, Math.round(v)])))} ms.`);
  }, T);

  it('TC-E24-02 tree renamed an operation with move --name: matched by route', async () => {
    const rp = await repo();
    moveOperation(rp, 'getOrder', 'retrieveOrder');
    rp.commit('move --name');
    const d = upstreamDoc();
    d.paths['/orders'].get.summary = 'List all orders';
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(opBy(r, 'bo', 'getOrder')).toBe('route');
    expect(r.detail!.bo.ops.get('getOrder')).toBe('retrieveOrder');
    expect(rp.exists('api/operations/retrieveOrder/operation.yaml')).toBe(true);
    expect(rp.exists('api/operations/getOrder/operation.yaml')).toBe(false);
    expect(r.files.renamed).toEqual([]);
  }, T);

  it('TC-E24-03 tree renamed and upstream edited the operation: matched by route; edit applied', async () => {
    const rp = await repo();
    moveOperation(rp, 'getOrder', 'retrieveOrder');
    rp.commit('move --name');
    const d = upstreamDoc();
    d.paths['/orders/{id}'].get.parameters.push({ name: 'expand', in: 'query', schema: { type: 'boolean' } });
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(opBy(r, 'bo', 'getOrder')).toBe('route');
    const op = parseYaml(rp.read('api/operations/retrieveOrder/operation.yaml'));
    expect(op.parameters.map((p: { name: string }) => p.name)).toContain('expand');
    expect(rp.exists('api/operations/getOrder')).toBe(false);
  }, T);

  it('TC-E24-04 upstream changed an operationId (same route, similar content): folder renamed as by move --name; breaking note', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.paths['/orders/{id}'].get.operationId = 'fetchOrder';
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(opBy(r, 'tb', 'fetchOrder')).toBe('route');
    expect(r.operationRenames).toEqual([expect.objectContaining({ from: 'getOrder', to: 'fetchOrder', breaking: true, side: 'upstream' })]);
    expect(r.findings.some((f) => f.message.template === 'upstream-operation-rename' && /Breaking/.test(f.message.text))).toBe(true);
    note(E, 'No rule ID exists for "upstream renamed an operationId" (breaking note) or for "split.names entry ignored" (information); the POC reports both under SP-003 with their own templates. Proposal: give them templates of SP-003 in the catalogue or new SP IDs.');
    expect(rp.exists('api/operations/fetchOrder/operation.yaml')).toBe(true);
    expect(rp.exists(local('fetchOrder', 'GetOrderOrder'))).toBe(true); // file names pinned (move --name without --cascade)
    expect(rp.exists('api/operations/getOrder')).toBe(false);
    expect(r.files.renamed).toContainEqual({ from: 'api/operations/getOrder/operation.yaml', to: 'api/operations/fetchOrder/operation.yaml' });
    expect(r.gate?.ok).toBe(true);
  }, T);

  it('TC-E24-05 upstream operation without operationId whose path changed: removal plus addition (decision 35)', async () => {
    const withHealth = (path: string) => { const d = upstreamDoc(); d.paths[path] = { get: { summary: 'Health', responses: { '200': { description: 'OK' } } } }; return d; };
    const rp = await repo(withHealth('/health'));
    const oldOp = [...(await rp.env(async () => (await import('node:fs')).readdirSync(rp.sb.path('api/operations'))))].find((x) => /health/i.test(x))!;
    expect(oldOp).toBeDefined();
    rp.setInput(withHealth('/healthz'));
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    const newOp = r.files.created.find((p) => /operation\.yaml$/.test(p))!;
    expect(newOp).toMatch(/[Hh]ealthz/);
    expect(r.files.removed).toContain(`api/operations/${oldOp}/operation.yaml`);
    expect(r.operationRenames).toEqual([]);
    note(E, `TC-E24-05: generated operationIds (${oldOp} → ${newOp.split('/')[2]}) are never paired by similarity, so a path change of an operation without operationId is a removal plus an addition (decision 35).`);
  }, T);

  it('TC-E24-06 local schema matched by file name; by position after an upstream rename; by fingerprint', async () => {
    const B = await splitSide('base', upstreamDoc());
    // (a) file name: the tree as split produced it
    const O = await splitSide('current', upstreamDoc());
    const m1 = matchSides(B, new Side('current', 'api', new Map([...O.files].map(([p, f]) => [p, f.text]))), { label: 'base-tree' });
    expect(m1.by.get(local('getOrder', 'GetOrderCustomer'))).toBe('name');
    // (b) upstream renamed Customer → Client: matched by position (properties/customer of the matched Order copy)
    const d2 = upstreamDoc();
    d2.components.schemas.Client = d2.components.schemas.Customer; delete d2.components.schemas.Customer;
    for (const s of [d2.components.schemas.Order, d2.components.schemas.NewOrder]) s.properties.customer = ref('Client');
    const T2 = await splitSide('incoming', d2);
    const m2 = matchSides(T2, B, { label: 'upstream-base', components: true });
    expect(m2.by.get(local('getOrder', 'GetOrderClient'))).toBe('position');
    expect(m2.files.get(local('getOrder', 'GetOrderClient'))).toBe(local('getOrder', 'GetOrderCustomer'));
    // (c) renamed and moved to another property: matched by structural fingerprint
    const d3 = upstreamDoc();
    d3.components.schemas.Buyer = d3.components.schemas.Customer; delete d3.components.schemas.Customer;
    for (const s of [d3.components.schemas.Order, d3.components.schemas.NewOrder]) { delete s.properties.customer; s.properties.buyer = ref('Buyer'); }
    d3.components.schemas.NewOrder.required = ['buyer'];
    const T3 = await splitSide('incoming', d3);
    const m3 = matchSides(T3, B, { label: 'upstream-base', components: true });
    expect(m3.by.get(local('getOrder', 'GetOrderBuyer'))).toBe('fingerprint');
    expect(m3.files.get(local('getOrder', 'GetOrderBuyer'))).toBe(local('getOrder', 'GetOrderCustomer'));
    // zero wrong matches: every other file pairs with the same path; the renamed component pairs with the old copy
    for (const m of [m1, m2, m3]) for (const [x, y] of m.files) if (x !== y && x.replace(/Client|Buyer/, 'Customer') !== y) wrongMatches.push(`${x}→${y}`);
  }, T);

  it('TC-E24-07 two candidates within 0.1: SP-004 with scores and commands; nothing merged', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    const get = d.paths['/orders/{id}'].get;
    delete d.paths['/orders/{id}'].get;
    d.paths['/orders/{id}/a'] = { get: { ...get, operationId: 'fetchOrderA' } };
    d.paths['/orders/{id}/b'] = { get: { ...get, operationId: 'fetchOrderB' } };
    rp.setInput(d);
    const before = rp.read('api/operations/getOrder/operation.yaml');
    const r = await rp.sync();
    expect(r.exitCode).toBe(1);
    expect(r.stopped?.rule).toBe('SP-004');
    const f = r.findings.find((x) => x.rule === 'SP-004')!;
    expect(f.location.file).toBe('api/operations/getOrder/operation.yaml');
    expect((f.actual as { score: number }[]).length).toBe(2);
    const [s1, s2] = (f.actual as { score: number }[]).map((c) => c.score);
    expect(Math.abs(s1! - s2!)).toBeLessThan(0.1);
    expect(f.remediation.choices!.map((c) => c.command)).toEqual([
      'apicli split --sync --match api/operations/getOrder/operation.yaml=api/operations/fetchOrderA/operation.yaml',
      'apicli split --sync --match api/operations/getOrder/operation.yaml=api/operations/fetchOrderB/operation.yaml',
    ]);
    expect(r.writes.size).toBe(0);
    expect(rp.read('api/operations/getOrder/operation.yaml')).toBe(before);
    expect(rp.exists('api/operations/fetchOrderA')).toBe(false);
    note(E, 'SP-004 between the old and the new upstream names a base file and a planned path of the new upstream tree, which is not a tree file; `--match` therefore accepts `<base-file>=<new-upstream-path>` as well as `<base-file>=<tree-file>` (either orientation). The ambiguity is reported from the entity that has several candidates (here the base operation).');
  }, T);

  it('TC-E24-08 same with --match: proceeds with the given pair', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    const get = d.paths['/orders/{id}'].get;
    delete d.paths['/orders/{id}'].get;
    d.paths['/orders/{id}/a'] = { get: { ...get, operationId: 'fetchOrderA' } };
    d.paths['/orders/{id}/b'] = { get: { ...get, operationId: 'fetchOrderB' } };
    rp.setInput(d);
    const r = await rp.sync({ match: [['api/operations/getOrder/operation.yaml', 'api/operations/fetchOrderA/operation.yaml']] });
    expect(r.status).toBe('synced');
    expect(opBy(r, 'tb', 'fetchOrderA')).toBe('forced');
    expect(rp.exists('api/operations/fetchOrderA/operation.yaml')).toBe(true);
    expect(rp.exists(local('fetchOrderA', 'GetOrderOrder'))).toBe(true);
    expect(rp.exists('api/operations/fetchOrderB/operation.yaml')).toBe(true);
    expect(rp.exists('api/operations/getOrder')).toBe(false);
  }, T);

  let tc09: { rp: Repo; r: SyncResult } | undefined;
  it('TC-E24-09 placement row: success response starts using an error model: pinned; IS-009 blocks check; SP-003 attached (demote to copies)', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.components.schemas.Order.properties.warnings = { type: 'array', items: ref('FieldError') };
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(rp.exists('api/shared/errors/FieldError.yaml')).toBe(true);
    expect(rp.exists(local('getOrder', 'GetOrderFieldError'))).toBe(false);
    expect(rp.read(local('getOrder', 'GetOrderOrder'))).toContain('$ref: ../../../shared/errors/FieldError.yaml');
    const mig = r.migrations.find((m) => m.component === 'FieldError')!;
    expect(mig).toMatchObject({ reason: 'error-model-use', optional: false, from: { kind: 'shared-error' }, to: { kind: 'copies' } });
    expect(mig.creates).toContain(local('getOrder', 'GetOrderFieldError'));
    expect(mig.removes).toEqual(['api/shared/errors/FieldError.yaml']);
    const is009 = r.findings.filter((f) => f.rule === 'IS-009');
    expect(is009.length).toBeGreaterThan(0);
    expect(is009[0]!.remediation.command).toBe('apicli fix --only SP-003 --write');
    const sp003 = r.findings.find((f) => f.rule === 'SP-003' && (f.actual as { id: string }).id === mig.id)!;
    expect(sp003.blocks).toEqual(expect.arrayContaining(is009.map((f) => f.id)));
    expect(r.exitCode).toBe(1); // IS-009 blocks check
    const chk = await checkStore(new FsStore(rp.sb.dir));
    expect(chk.findings.some((f) => f.rule === 'IS-009' && f.level === 'E')).toBe(true);
    tc09 = { rp, r };
  }, T);

  it('TC-E24-10 placement row: enum gains pattern: pinned; SP-003', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.components.schemas.OrderStatus.pattern = '^[a-z]+$';
    rp.setInput(d);
    const r = await rp.sync();
    expect(rp.read('api/shared/enums/OrderStatus.yaml')).toContain('pattern:');
    expect(rp.exists(local('getOrder', 'GetOrderOrderStatus'))).toBe(false);
    expect(r.migrations.find((m) => m.component === 'OrderStatus')).toMatchObject({ reason: 'shape-change', from: { kind: 'shared-enum' }, to: { kind: 'copies' } });
    expect(r.findings.some((f) => f.rule === 'SP-003' && f.level === 'W')).toBe(true);
  }, T);

  it('TC-E24-11 placement row: shared scalar becomes a body root: pinned; SP-003', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.paths['/orders'].get.responses['202'] = { description: 'Accepted', content: { 'application/json': { schema: ref('Uuid') } } };
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(rp.exists(local('listOrders', 'ListOrdersUuid'))).toBe(false);
    expect(parseYaml(rp.read('api/operations/listOrders/operation.yaml')).responses['202'].content['application/json'].schema.$ref).toBe('../../shared/types/Uuid.yaml');
    expect(rp.read('api/shared/types/Uuid.yaml')).not.toContain('apispectree:copy');
    expect(r.migrations.find((m) => m.component === 'Uuid')).toMatchObject({ reason: 'body-root-use', creates: [local('listOrders', 'ListOrdersUuid')] });
  }, T);

  it('TC-E24-12 placement row: 2xx added next to a lone default: pinned; SP-003', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.paths['/orders/{id}'].delete.responses['204'] = { description: 'Deleted' };
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(rp.exists(local('deleteOrder', 'Problem'))).toBe(true);
    expect(rp.exists('api/shared/errors/Problem.yaml')).toBe(false);
    expect(parseYaml(rp.read('api/operations/deleteOrder/operation.yaml')).responses['204']).toEqual({ description: 'Deleted' });
    expect(r.migrations.find((m) => m.component === 'Problem')).toMatchObject({ reason: 'status-class-change', from: { kind: 'copies' }, to: { kind: 'shared-error', files: ['api/shared/errors/Problem.yaml'] } });
  }, T);

  it('TC-E24-13 placement row: inline object crosses the extraction threshold: pinned inline; optional SP-003', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.components.schemas.Order.properties.address.properties.line2 = { type: 'string' };
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(rp.exists(local('getOrder', 'GetOrderOrderAddress'))).toBe(false);
    const order = parseYaml(rp.read(local('getOrder', 'GetOrderOrder')));
    expect(Object.keys(order.properties.address.properties)).toContain('line2');
    const m = r.migrations.filter((x) => x.reason === 'extraction');
    expect(m.length).toBe(3);
    expect(m.every((x) => x.optional)).toBe(true);
    expect(r.findings.filter((f) => f.rule === 'SP-003' && f.level === 'I' && f.message.template === 'placement-migration').length).toBe(3);
  }, T);

  it('TC-E24-14 placement row: component no longer used by any operation: pinned; SP-003 (move to exports)', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.paths['/orders'].get.responses.default.content['application/json'].schema = ref('ValidationError');
    d.paths['/orders/{id}'].get.responses['404'].content['application/json'].schema = ref('ValidationError');
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(rp.exists('api/shared/errors/Error.yaml')).toBe(true);
    expect(rp.exists('api/exports/Error.yaml')).toBe(false);
    expect(r.migrations.find((m) => m.component === 'Error')).toMatchObject({ reason: 'unused', moves: [{ from: 'api/shared/errors/Error.yaml', to: 'api/exports/Error.yaml' }] });
  }, T);

  it('TC-E24-15 fix --only SP-003 --write for TC-09: migration applied under planned; new names listed', async () => {
    expect(tc09).toBeDefined();
    const { rp, r } = tc09!;
    const files = new Map<string, string>();
    const fs = new FsStore(rp.sb.dir);
    for (const p of [...await fs.list('api'), 'apispectree.yaml']) if (!p.includes('/upstream/')) files.set(p, Buffer.from((await fs.read(p))!).toString('utf8'));
    const migs = r.migrations.filter((m) => !m.optional);
    const res = await applyPlacementMigration({ cwd: rp.sb.dir, files, root: 'api', migrations: migs, write: true });
    expect(res.gate.ok).toBe(true);
    expect(res.gate.mode).toBe('planned');
    expect(res.applied).toBe(true);
    expect(res.newNames).toEqual(['CreateOrderFieldError', 'GetOrderFieldError', 'ListOrdersFieldError']);
    expect(res.removedNames).toEqual(['FieldError']);
    note(E, 'applyPlacementMigration re-homes the tree\'s current content (tree edits survive) into split\'s placement; the extraction row (optional) and the body-root local copy row are reported but not applied automatically in the POC.');
    expect(rp.exists(local('createOrder', 'ValidationError'))).toBe(true); // reached by one operation: keeps its name
    expect(rp.exists('api/shared/errors/FieldError.yaml')).toBe(false);
    expect(rp.read(local('getOrder', 'GetOrderOrder'))).toContain('$ref: ./GetOrderFieldError.yaml');
    const chk = await checkStore(new FsStore(rp.sb.dir));
    expect(chk.findings.filter((f) => f.rule === 'IS-009')).toEqual([]);
    note(E, 'TC-E24-15: Track C\'s `fix` is not wired to SP-003; the migration is applied by applyPlacementMigration() (the function `fix --only SP-003 --write` should call), with gate `planned` and a `placement-migration` planned change.');
  }, T);

  it('TC-E24-16 split.names entry for a matched entity: ignored; information finding', async () => {
    const rp = await repo();
    rp.edit('apispectree.yaml', (t) => t.replace('  source: default\n', '  source: default\n  names:\n    getOrder/Order: GetOrderDetails\n'));
    rp.commit('add a split.names entry');
    const d = upstreamDoc();
    d.components.schemas.Order.properties.note.maxLength = 800;
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(rp.exists(local('getOrder', 'GetOrderDetails'))).toBe(false);
    expect(rp.read(local('getOrder', 'GetOrderOrder'))).toContain('maxLength: 800');
    const info = r.findings.find((f) => f.message.template === 'split-names-ignored')!;
    expect(info.level).toBe('I');
    expect(info.actual).toEqual({ key: 'getOrder/Order', value: 'GetOrderDetails' });
    note(E, 'TC-E24-16: B is re-split with today\'s split options (split.names, operationIds, localTypes). An option change since the last sync changes B like a profile change would (here GetOrderOrder became GetOrderDetails in B, and B↔O fell back to position matching). Proposal: record a digest of the split options in the sync record and treat a change like a profile change.');
  }, T);

  it('TC-E24-17 new upstream operation reaching a component with an existing copy group: new copy linked to the group origin', async () => {
    const rp = await repo();
    const d = upstreamDoc();
    d.paths['/orders/search'] = { post: { operationId: 'aaSearchOrders', summary: 'Search', responses: { '200': { description: 'Found', content: { 'application/json': { schema: { type: 'array', items: ref('Order') } } } } } } };
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    const copy = local('aaSearchOrders', 'AaSearchOrdersOrder');
    expect(r.files.created).toContain(copy);
    expect(rp.read(copy)).toContain('# apispectree:copy-of ../../createOrder/schemas/CreateOrderOrder.yaml');
    expect(rp.read(local('createOrder', 'CreateOrderOrder'))).toContain('# apispectree:copy ../../aaSearchOrders/schemas/AaSearchOrdersOrder.yaml');
    note(E, 'Pinned files take their link header from the current tree; copy groups of pinned components are recomputed with the tree\'s origin kept, so a new copy links to the existing origin (CreateOrderOrder) although split alone would now pick aaSearchOrders as origin.');
    expect(r.gate?.ok).toBe(true);
  }, T);

  it('TC-E24-M matching time on the largest corpus contract with 5 % random upstream changes; zero wrong matches in the fixture set', async () => {
    expect(wrongMatches).toEqual([]);
    const avail = availableCorpus();
    const pickIds = ['github-rest-3.1'];
    for (const id of pickIds) {
      const e = avail.find((x) => x.id === id);
      if (!e) { note(E, `corpus ${id} not cached; matching time not measured for it`); continue; }
      const raw = readCorpus(e);
      const doc = (e.file.endsWith('.json') ? JSON.parse(raw) : parseYaml(raw, { maxAliasCount: -1 })) as Doc;
      // 5 % random changes: seeded; description edits and one enum/maxLength-like change per touched schema
      let seed = 42;
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
      const d2 = JSON.parse(JSON.stringify(doc)) as Doc;
      let changed = 0;
      const schemas = Object.entries((d2.components?.schemas ?? {}) as Record<string, Record<string, unknown>>);
      for (const [, s] of schemas) if (rnd() < 0.05 && s && typeof s === 'object') { s.description = `${String(s.description ?? '')} (changed)`; changed++; }
      for (const pi of Object.values(d2.paths ?? {}) as Record<string, Record<string, unknown>>[]) for (const [m, op] of Object.entries(pi ?? {})) if (/^(get|put|post|delete|patch)$/.test(m) && op && typeof op === 'object' && rnd() < 0.05) { (op as Record<string, unknown>).summary = `${String((op as Record<string, unknown>).summary ?? '')} (changed)`; changed++; }
      const so = { root: 'api', asOf: '2000-01-01', upgrade: true, dropUnused: true, manifest: { name: 'x' } as never };
      const t0 = performance.now();
      const Br = await splitPlanner({ store: new MemoryStore({ 'in/o.yaml': raw }), entry: 'in/o.yaml' }, so);
      await new Promise((r) => setTimeout(r, 0));
      const Tr = await splitPlanner({ store: new MemoryStore({ 'in/o.yaml': stringify(d2, { aliasDuplicateObjects: false }) }), entry: 'in/o.yaml' }, so);
      const splitMs = performance.now() - t0;
      if (Br.stopped || Tr.stopped) { note(E, `corpus ${id}: split stopped (${Br.stopped?.reason ?? Tr.stopped?.reason})`); continue; }
      await new Promise((r) => setTimeout(r, 0));
      const t1 = performance.now();
      const B = Side.fromSplit('base', 'api', Br), T0 = Side.fromSplit('incoming', 'api', Tr);
      const O = new Side('current', 'api', Br.files);
      const t2 = performance.now();
      const tb = matchSides(T0, B, { label: 'upstream-base', components: true, noSimilarityForGenerated: true });
      const t3 = performance.now();
      const bo = matchSides(B, O, { label: 'base-tree' });
      const t4 = performance.now();
      const wrong = [...tb.files].filter(([x, y]) => { const a = T0.get(x)!, b = B.get(y)!; return a.path !== b.path; }).length;
      measure(E, `matching.${id}`, { files: B.files.size, operations: B.ops.size, upstreamChanges: changed, splitBothMs: Math.round(splitMs), indexMs: Math.round(t2 - t1), matchUpstreamToBaseMs: Math.round(t3 - t2), matchBaseToTreeMs: Math.round(t4 - t3), matchedFiles: tb.files.size, unmatchedUpstream: T0.files.size - tb.files.size, ambiguous: tb.ambiguous.length + bo.ambiguous.length, pathMismatches: wrong, by: Object.fromEntries([...new Set(tb.by.values())].map((b) => [b, [...tb.by.values()].filter((x) => x === b).length])) });
      expect(tb.ambiguous.length + bo.ambiguous.length).toBe(0);
      expect(wrong).toBe(0);
    }
  }, 900_000);
});
