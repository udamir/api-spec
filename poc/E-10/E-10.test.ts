import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { availableCorpus, readCorpus } from '../../test/corpus/corpus.ts';
import { parse as parseYamlText } from 'yaml';
import { MemoryStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { assemble } from '../../src/assemble/assemble.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { canonicalJson, clone } from '../../src/util/canon.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { buildModel, canonicalModelJson, routeKey, type MNode } from '../../src/compare/model.ts';
import { runGate } from '../../src/compare/gates.ts';
import { compareInputFromTree } from '../../src/compare/fromTree.ts';
import type { GateInput, PlannedChange } from '../../src/compare/types.ts';
import { measure, note, POC_ROOT, time } from '../lib.ts';
import { diamondDoc, mulberry32, petDoc, plannedPair, recursiveDoc, reorderCanonical, syntheticDoc } from './fixtures.ts';

type Doc = Record<string, any>;

async function sample(mutate?: (files: Record<string, string>) => void) {
  const files = sampleTreeFiles();
  mutate?.(files);
  const tree = await loadTree(new MemoryStore(files));
  return { tree, ...compareInputFromTree(tree) };
}
function editFile(files: Record<string, string>, path: string, ctx: string, edit: (v: any) => void) {
  const v = parseYamlText(files[path]!);
  edit(v);
  files[path] = serializeValue(v, ctx);
}
function preserve(b: { doc: Doc; origins?: any; lineOf?: any }, a: { doc: Doc; origins?: any; lineOf?: any }) {
  const input: GateInput = { mode: 'preserve', before: b.doc, after: a.doc };
  if (b.origins) { input.beforeOrigins = b.origins; input.beforeLineOf = b.lineOf; }
  if (a.origins) { input.afterOrigins = a.origins; input.afterLineOf = a.lineOf; }
  return runGate(input);
}
const CO = '/components/schemas';

// ---- split round trip (Track A3's split; dynamic so the suite runs before integration) ----
const splitPath = '../../src/split/split.ts';
const splitMod: any = await import(/* @vite-ignore */ splitPath).catch(() => undefined);
const hasSplit = typeof splitMod?.splitPlanner === 'function';
const itSplit = hasSplit ? it : it.skip;
const pending = hasSplit ? '' : ' (pending: split not yet available)';

/** Corpus contracts small enough for the unit suite (large ones run in E-05 TC-25 / E-12 TC-12) plus hand-written fixtures. */
const UNIT_CORPUS = new Set(['petstore-3.1', 'train-travel', 'kubernetes-apps-v1']);
function corpusDocs(): { name: string; doc: Doc; upgrade?: boolean }[] {
  const out: { name: string; doc: Doc; upgrade?: boolean }[] = [];
  for (const e of availableCorpus()) if (UNIT_CORPUS.has(e.id)) out.push({ name: e.id, doc: parseYamlText(readCorpus(e)), ...(e.version === '3.0' ? { upgrade: true } : {}) });
  out.push({ name: 'fixture:planned', doc: plannedPair().before });
  out.push({ name: 'fixture:recursive', doc: recursiveDoc({ node: 'Node', a: 'A', b: 'B' }) });
  out.push({ name: 'fixture:pets', doc: petDoc('Cat') });
  out.push({ name: 'fixture:synthetic', doc: syntheticDoc(20, 12) });
  return out;
}
/** Adapter over Track A3's `splitPlanner({ store, entry }, opts)` (SplitResult: files Map, planned, inputDoc). */
async function runSplit(doc: Doc, upgrade = false): Promise<{ files: Record<string, string>; planned: PlannedChange[]; inputDoc: Doc }> {
  const r = await splitMod.splitPlanner({ store: new MemoryStore({ 'input/openapi.json': JSON.stringify(doc) }), entry: 'input/openapi.json' }, { asOf: '2026-09-27', dropUnused: true, upgrade });
  if (r.stopped) throw new Error(`split stopped: ${r.stopped.rule} ${r.stopped.reason}`);
  return { files: Object.fromEntries(r.files), planned: r.planned, inputDoc: r.inputDoc };
}

describe('E-10 effective model and equality gates', () => {
  itSplit(`TC-E10-01 corpus: split then bundle keep gives an equal model${pending}`, async () => {
    for (const c of corpusDocs()) {
      const s = await runSplit(c.doc, c.upgrade);
      const tree = await loadTree(new MemoryStore(s.files));
      const t = compareInputFromTree(tree);
      const { value: res, ms } = time(() => runGate({ mode: 'planned', before: s.inputDoc, after: t.doc, planned: s.planned, afterOrigins: t.origins, afterLineOf: t.lineOf }));
      measure('E-10', `gate ms ${c.name}`, Math.round(ms));
      expect(res.differences, c.name).toEqual([]);
    }
  });
  itSplit(`TC-E10-02 corpus: split twice gives byte-identical trees${pending}`, async () => {
    for (const c of corpusDocs()) {
      const a = await runSplit(c.doc, c.upgrade);
      const b = await runSplit(c.doc, c.upgrade);
      expect(canonicalJson(b.files), c.name).toBe(canonicalJson(a.files));
    }
  });
  itSplit(`TC-E10-03 corpus: bundle, split, bundle gives byte-identical bundles${pending}`, async () => {
    for (const c of corpusDocs()) {
      const t1 = await loadTree(new MemoryStore((await runSplit(c.doc, c.upgrade)).files));
      const b1 = compareInputFromTree(t1).doc; // bundle keep, examples inlined so the bundle is one document
      const t2 = await loadTree(new MemoryStore((await runSplit(b1)).files));
      const b2 = compareInputFromTree(t2).doc;
      expect(canonicalJson(b2), c.name).toBe(canonicalJson(b1));
    }
  });

  it('TC-E10-00 sample tree: model facts, stats and self-equality', async () => {
    const s = await sample();
    const { value: m, ms } = time(() => buildModel(s.doc, { origins: s.origins }));
    expect([...m.operations.keys()]).toEqual(['GET /api/v1/orders', 'GET /api/v1/orders/{}', 'POST /api/v1/orders', 'webhook POST orderCreated']);
    expect(m.names.securitySchemes).toEqual(['OAuth2']);
    expect(m.discriminators).toHaveLength(1);
    expect(Object.keys(m.discriminators[0]!.values)).toEqual(['bank', 'card']);
    expect(m.security.find((x) => x.scope === 'root')!.requirements).toEqual(['OAuth2[orders.read]']);
    expect([...m.exports.keys()]).toEqual(['schemas/LegacyAuditRecord']);
    expect(m.examples.size).toBe(1);
    // canonical JSON keeps protected order as pairs and has no references or tree-only extensions
    const cj = canonicalModelJson(m.operations.get('POST /api/v1/orders')!.node as MNode);
    expect(cj).not.toContain('$ref');
    expect(cj).not.toContain('x-apispectree');
    expect(cj).toContain('"$ordered":[["customer"');
    expect(preserve(s, s).ok).toBe(true);
    measure('E-10', 'sample model build ms', Math.round(ms * 100) / 100);
    measure('E-10', 'sample model nodes', m.stats.nodes);
    measure('E-10', 'sample hash-cons hit rate', Math.round((m.stats.hashHits / m.stats.nodes) * 1000) / 1000);
    measure('E-10', 'sample schema memo hits / builds', `${m.stats.memoHits} / ${m.stats.schemaBuilds}`);
  });

  it('TC-E10-04 negative: dependentRequired added in a tree file fails with pointers, file and line on both sides', async () => {
    const b = await sample();
    const file = 'api/operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml';
    const a = await sample((f) => editFile(f, file, 'Schema', (v) => { v.dependentRequired = { note: ['customer'] }; }));
    const r = preserve(b, a);
    expect(r.ok).toBe(false);
    const d = r.differences[0]!;
    expect(d.kind).toBe('operation');
    expect(d.key).toBe('POST /api/v1/orders');
    expect(d.after).toMatchObject({ pointer: `${CO}/V1CreateOrderRequest/dependentRequired`, file, filePointer: '/dependentRequired' });
    expect(d.after!.line).toBeGreaterThan(1);
    expect(d.before).toMatchObject({ pointer: `${CO}/V1CreateOrderRequest`, file, filePointer: '' });
    expect(d.before!.line).toBe(1);
    note('E-10', `TC-04 first difference: before ${d.before!.file}:${d.before!.line} ${d.before!.pointer}; after ${d.after!.file}:${d.after!.line} ${d.after!.filePointer}. For a keyword present on one side only the other side reports the enclosing node.`);
  });

  it('TC-E10-05 negative: unevaluatedProperties false fails', async () => {
    const b = await sample();
    const doc = clone(b.doc) as Doc;
    doc.components.schemas.Error.unevaluatedProperties = false;
    const r = preserve(b, { ...b, doc });
    expect(r.ok).toBe(false);
    expect(r.differences.every((d) => d.after!.pointer === `${CO}/Error/unevaluatedProperties`)).toBe(true);
    expect(r.differences.map((d) => d.key).sort()).toEqual(['GET /api/v1/orders', 'GET /api/v1/orders/{}', 'POST /api/v1/orders']);
    expect(r.differences[0]!.after!.file).toBe('api/shared/errors/Error.yaml');
  });

  it('TC-E10-06 negative: "null" added to a type array fails', async () => {
    const b = await sample();
    const doc = clone(b.doc) as Doc;
    doc.components.schemas.V1CreateOrderRequest.properties.note.type = ['string', 'null'];
    const r = preserve(b, { ...b, doc });
    expect(r.ok).toBe(false);
    expect(r.differences[0]!.after!.pointer).toBe(`${CO}/V1CreateOrderRequest/properties/note/type`);
    // and on an existing type array (V1ListOrdersResponse.next is ["string","null"]): removing "null"
    const doc2 = clone(b.doc) as Doc;
    doc2.components.schemas.V1ListOrdersResponse.properties.next.type = ['string'];
    const r2 = preserve(b, { ...b, doc: doc2 });
    expect(r2.differences[0]!.after!.pointer).toMatch(/\/properties\/next\/type/);
  });

  it('TC-E10-07 negative: swapping two properties fails (protected order)', async () => {
    const b = await sample();
    const doc = clone(b.doc) as Doc;
    const p = doc.components.schemas.V1CreateOrderRequest.properties;
    doc.components.schemas.V1CreateOrderRequest.properties = { payment: p.payment, customer: p.customer, callbackUrl: p.callbackUrl, note: p.note };
    const r = preserve(b, { ...b, doc });
    expect(r.ok).toBe(false);
    expect(r.differences[0]!.before!.pointer).toBe(`${CO}/V1CreateOrderRequest/properties/customer`);
    expect(r.differences[0]!.after!.pointer).toBe(`${CO}/V1CreateOrderRequest/properties/payment`);
  });

  it('TC-E10-08 negative: changed $comment and changed x-* payload fail', async () => {
    const b = await sample();
    const base = clone(b.doc) as Doc;
    base.components.schemas.Uuid.$comment = 'v4 only';
    base.paths['/api/v1/orders'].get['x-rate-limit'] = { perMinute: 60 };
    base['x-owner'] = { team: 'orders' };
    const c1 = clone(base); c1.components.schemas.Uuid.$comment = 'any version';
    const c2 = clone(base); c2.paths['/api/v1/orders'].get['x-rate-limit'] = { perMinute: 61 };
    const c3 = clone(base); c3['x-owner'] = { team: 'billing' };
    const c4 = clone(base); c4['x-apispectree-template'] = 'ignored'; c4.paths['/api/v1/orders'].get['x-apispectree-route'] = 'GET /api/v1/orders';
    const r1 = preserve({ doc: base }, { doc: c1 });
    expect(r1.ok).toBe(false);
    expect(r1.differences.map((d) => d.after!.pointer)).toContain(`${CO}/Uuid/$comment`);
    const r2 = preserve({ doc: base }, { doc: c2 });
    expect(r2.differences).toHaveLength(1);
    expect(r2.differences[0]!.after!.pointer).toBe('/paths/~1api~1v1~1orders/get/x-rate-limit');
    const r3 = preserve({ doc: base }, { doc: c3 });
    expect(r3.differences[0]).toMatchObject({ kind: 'root', after: { pointer: '/x-owner' } });
    expect(preserve({ doc: base }, { doc: c4 }).ok).toBe(true); // tree-only x-apispectree-* is removed
  });

  it('TC-E10-09 negative: changed example value fails the independent example check', async () => {
    const b = await sample();
    const file = 'api/operations/v1CreateOrder/examples/response-201.application-json.default.yaml';
    const a = await sample((f) => editFile(f, file, 'Example', (v) => { v.value.status = 'paid'; }));
    const r = preserve(b, a);
    expect(r.ok).toBe(false);
    const ex = r.differences.find((d) => d.kind === 'example')!;
    expect(ex.key).toBe('POST /api/v1/orders|responses/201/content/application~1json/examples/default/value');
    const op = r.differences.find((d) => d.kind === 'operation')!;
    expect(op.after!.file).toBe(file);
    expect(op.after!.filePointer).toBe('/value');
  });

  it('TC-E10-10 recursive schemas renamed as copies hash identically (rename invariance)', () => {
    const m1 = buildModel(recursiveDoc({ node: 'Node', a: 'A', b: 'B' }));
    const m2 = buildModel(recursiveDoc({ node: 'GetTreeNode', a: 'GetTreeA', b: 'GetTreeB' }));
    expect(m1.stats.cyclicSchemas).toBe(3);
    expect(m2.operations.get('GET /tree')!.hash).toBe(m1.operations.get('GET /tree')!.hash);
    const cj = canonicalModelJson(m1.operations.get('GET /tree')!.node as MNode);
    expect(cj.match(/\{"\$cycle":\d\}/g)!.length).toBe(3); // Node.children.items, Node.parent, A.b (B is in A's SCC table)
    expect(cj).not.toContain('Node');
    // a structural change inside the cycle is still detected
    const d3 = recursiveDoc({ node: 'Node', a: 'A', b: 'B' }) as Doc;
    d3.components.schemas.B.properties.count.type = 'number';
    expect(buildModel(d3).operations.get('GET /tree')!.hash).not.toBe(m1.operations.get('GET /tree')!.hash);
    // the first difference is found inside the SCC table (B is only reached through A)
    const r3 = runGate({ mode: 'preserve', before: recursiveDoc({ node: 'Node', a: 'A', b: 'B' }), after: d3 });
    expect(r3.differences.map((d) => d.after!.pointer)).toEqual([`${CO}/B/properties/count/type`]);
    measure('E-10', 'recursive fixture: SCCs / refinement rounds / root ties', `${m1.stats.sccComponents} / ${m1.stats.refinementRounds} / ${m1.stats.rootTies}`);
    // entering the SCC through a different member gives a different (but name-independent) expansion
    const d4 = recursiveDoc({ node: 'Node', a: 'A', b: 'B' }) as Doc;
    d4.paths['/tree'].get.responses['200'].content['application/json'].schema.properties.pair = { $ref: '#/components/schemas/B' };
    expect(buildModel(d4).operations.get('GET /tree')!.hash).not.toBe(m1.operations.get('GET /tree')!.hash);
  });

  it('TC-E10-11 /users/{id} and /users/{userId} have the same operation key', () => {
    expect(routeKey('get', '/users/{id}')).toBe(routeKey('GET', '/users/{userId}'));
    const d = (p: string) => ({ openapi: '3.1.0', info: { title: 't', version: '1' }, paths: { [p]: { get: { responses: { '204': { description: 'x' } } } } } });
    expect([...buildModel(d('/users/{id}')).operations.keys()]).toEqual([...buildModel(d('/users/{userId}')).operations.keys()]);
    expect(buildModel(d('/users/{id}')).operations.get('GET /users/{}')!.hash).toBe(buildModel(d('/users/{userId}')).operations.get('GET /users/{}')!.hash);
  });

  it('TC-E10-12 planned: copy, rename, promotion, extraction, generated operationId, removal pass; each omission fails', () => {
    const { before, after, planned } = plannedPair();
    const r = runGate({ mode: 'planned', before, after, planned });
    expect(r.differences).toEqual([]);
    expect(r.ok).toBe(true);
    for (let i = 0; i < planned.length; i++) {
      const partial = planned.filter((_, j) => j !== i);
      const ri = runGate({ mode: 'planned', before, after, planned: partial });
      expect(ri.ok, `omitting ${planned[i]!.type}`).toBe(false);
    }
    // path-level parameter push-down and non-schema component resolution made /b equal
    expect(runGate({ mode: 'preserve', before, after }).ok).toBe(false);
  });

  it('TC-E10-12b planned: rename of scheme and operation, placement migration and ordering apply; wrong mode flags the change type', () => {
    const b = { openapi: '3.1.0', info: { title: 't', version: '1' }, security: [{ Old: [] }], paths: { '/x': { get: { operationId: 'getX', responses: { '200': { description: 'ok', links: { self: { operationId: 'getX' } } } } } } }, components: { securitySchemes: { Old: { type: 'http', scheme: 'bearer' } }, schemas: { P: { type: 'string' } } } };
    const a = { openapi: '3.1.0', info: { title: 't', version: '1' }, security: [{ New: [] }], paths: { '/x': { get: { operationId: 'readX', responses: { '200': { description: 'ok', links: { self: { operationId: 'readX' } } } } } } }, components: { securitySchemes: { New: { type: 'http', scheme: 'bearer' } }, schemas: { Q: { type: 'string' } } } };
    const planned: PlannedChange[] = [
      { type: 'rename', kind: 'scheme', from: 'Old', to: 'New' },
      { type: 'rename', kind: 'operation', from: 'getX', to: 'readX' },
      { type: 'placement-migration', renames: [{ from: 'P', to: 'Q' }], added: [], removed: [] },
      { type: 'ordering', file: 'api/openapi.yaml', pointer: '/tags' },
      { type: 'relocation', from: { file: 'a', pointer: '' }, to: { file: 'b', pointer: '' } },
    ];
    expect(runGate({ mode: 'planned', before: b, after: a, planned }).differences).toEqual([]);
    const wrong = runGate({ mode: 'preserve', before: b, after: a, planned });
    expect(wrong.differences.filter((d) => d.kind === 'unplanned-change-type').map((d) => d.key)).toEqual(['rename', 'rename', 'placement-migration', 'ordering', 'relocation']);
  });

  it('TC-E10-13 planned rename not listed fails the name-inventory check', () => {
    const { before, after, planned } = plannedPair();
    const r = runGate({ mode: 'planned', before, after, planned: planned.filter((p) => p.type !== 'rename') });
    expect(r.ok).toBe(false);
    const names = r.differences.find((d) => d.kind === 'names' && d.key === 'schemas')!;
    expect(names.detail).toEqual({ missing: ['Legacy'], extra: ['LegacyRecord'] });
    // model hashes of operations are unaffected by the rename
    expect(r.differences.filter((d) => d.kind === 'operation')).toEqual([]);
  });

  it('TC-E10-14 changed discriminator value fails the fact check although structures dereference equally', () => {
    const rename: PlannedChange[] = [{ type: 'rename', kind: 'schema', from: 'Cat', to: 'Kitty' }];
    // implicit mapping: renaming Cat changes the wire value "Cat" → "Kitty"
    const r = runGate({ mode: 'planned', before: petDoc('Cat'), after: petDoc('Kitty'), planned: rename });
    expect(r.ok).toBe(false);
    const disc = r.differences.find((d) => d.kind === 'discriminator')!;
    expect(disc).toBeDefined();
    const det = disc.detail as { missing: { values: Record<string, string> }[]; extra: { values: Record<string, string> }[] };
    expect(Object.keys(det.missing[0]!.values)).toEqual(['Cat', 'Dog']);
    expect(Object.keys(det.extra[0]!.values)).toEqual(['Dog', 'Kitty']);
    // the selected structures are identical: same hashes for the value sets
    expect(det.missing[0]!.values.Cat).toBe(det.extra[0]!.values.Kitty);
    // split's behaviour (decision 16): make the mapping explicit before renaming → passes
    const explicit = petDoc('Kitty', { Cat: '#/components/schemas/Kitty', Dog: '#/components/schemas/Dog' });
    expect(runGate({ mode: 'planned', before: petDoc('Cat'), after: explicit, planned: rename }).differences).toEqual([]);
    // explicit mapping value changed
    const changed = petDoc('Kitty', { cat: '#/components/schemas/Kitty', Dog: '#/components/schemas/Dog' });
    expect(runGate({ mode: 'planned', before: petDoc('Cat'), after: changed, planned: rename }).differences.some((d) => d.kind === 'discriminator')).toBe(true);
  });

  it('TC-E10-15 additive: new operation passes; new operation plus an edit elsewhere fails', async () => {
    const b = await sample();
    const a1 = clone(b.doc) as Doc;
    a1.paths['/api/v1/orders/{orderId}/cancel'] = { post: { operationId: 'v1CancelOrder', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/V1CancelOrderResponse' } } } } } } };
    a1.components.schemas.V1CancelOrderResponse = { type: 'object', properties: { id: { $ref: '#/components/schemas/Uuid' } } };
    const r1 = runGate({ mode: 'additive', before: b.doc, after: a1, planned: [{ type: 'new-operation', route: 'POST /api/v1/orders/{orderId}/cancel', operationId: 'v1CancelOrder', names: ['V1CancelOrderResponse'] }] });
    expect(r1.differences).toEqual([]);
    expect(runGate({ mode: 'additive', before: b.doc, after: a1 }).ok).toBe(true);
    const a2 = clone(a1);
    a2.paths['/api/v1/orders'].get.summary = 'List all orders';
    const r2 = runGate({ mode: 'additive', before: b.doc, after: a2 });
    expect(r2.ok).toBe(false);
    expect(r2.differences.map((d) => d.key)).toEqual(['GET /api/v1/orders']);
    // a schema added outside the new operation's closure also fails
    const a3 = clone(a1);
    a3.components.schemas.Stray = { type: 'string' };
    expect(runGate({ mode: 'additive', before: b.doc, after: a3 }).ok).toBe(false);
    // additive does not accept planned renames
    expect(runGate({ mode: 'additive', before: b.doc, after: a1, planned: [{ type: 'rename', kind: 'schema', from: 'A', to: 'B' }] }).differences[0]!.kind).toBe('unplanned-change-type');
  });

  it('TC-E10-16 20-level diamond (2^20 paths) builds in < 1 s and < 100 MiB', () => {
    const doc = diamondDoc(20);
    (globalThis as { gc?: () => void }).gc?.();
    const h0 = process.memoryUsage().heapUsed;
    const { value: m, ms } = time(() => buildModel(doc));
    const mib = Math.max(0, process.memoryUsage().heapUsed - h0) / 1048576;
    expect(ms).toBeLessThan(1000);
    expect(mib).toBeLessThan(100);
    expect(m.stats.schemaBuilds).toBe(21);
    measure('E-10', 'diamond-20 build ms', Math.round(ms * 100) / 100);
    measure('E-10', 'diamond-20 heap delta MiB', Math.round(mib * 100) / 100);
    measure('E-10', 'diamond-20 memo hits', m.stats.memoHits);
    // a change at the bottom is found through one path only
    const d2 = diamondDoc(20) as Doc;
    d2.components.schemas.S20.maxLength = 11;
    const r = runGate({ mode: 'preserve', before: doc, after: d2 });
    expect(r.differences).toHaveLength(1);
    expect(r.differences[0]!.after!.pointer).toBe(`${CO}/S20/maxLength`);
  });

  it('TC-E10-17 property: random reordering of non-protected maps and sets leaves every hash unchanged', async () => {
    const s = await sample();
    const docs: Doc[] = [s.doc, plannedPair().before, recursiveDoc({ node: 'N', a: 'A', b: 'B' }), petDoc('Cat'), syntheticDoc(6, 5)];
    const ref = docs.map((d) => buildModel(d));
    fc.assert(fc.property(fc.integer({ min: 1, max: 2 ** 31 - 1 }), fc.integer({ min: 0, max: docs.length - 1 }), (seed, i) => {
      const shuffled = reorderCanonical(docs[i], 'OpenAPI', mulberry32(seed)) as Doc;
      const m = buildModel(shuffled);
      const r = ref[i]!;
      expect(m.root.hash).toBe(r.root.hash);
      expect([...m.operations].map(([k, v]) => [k, v.hash])).toEqual([...r.operations].map(([k, v]) => [k, v.hash]));
      expect(runGate({ mode: 'preserve', before: docs[i]!, after: shuffled }).differences).toEqual([]);
    }), { numRuns: 200, seed: 1017 });
    // and a protected-order swap is detected by the same machinery (control)
    const ctl = clone(s.doc) as Doc;
    ctl.components.schemas.OrderStatus.enum = ['paid', 'pending', 'shipped', 'cancelled'];
    expect(runGate({ mode: 'preserve', before: s.doc, after: ctl }).ok).toBe(false);
  });

  it('TC-E10-18b scale: recorded Stripe split + round-trip gate (569k-file full-copy tree, poc/E-10/scaleRun.ts)', () => {
    const f = join(POC_ROOT, 'E-10', 'scale-stripe.json');
    if (!existsSync(f)) { note('E-10', 'TC-18b: no recorded Stripe scale run (run poc/E-10/scaleRun.ts stripe)'); return; }
    const r = JSON.parse(readFileSync(f, 'utf8'));
    expect(r.ok).toBe(true);
    expect(r.differences).toBe(0);
    measure('E-10', 'stripe scale run (recorded)', { files: r.files, wallSeconds: r.wallSeconds, peakRssGiB: +(r.peakRssBytes / 2 ** 30).toFixed(2), stages: r.stages, gateStages: r.gateStages, recorded: r.recorded });
    note('E-10', `Scale (TC-E12-12 input, recorded ${r.recorded}): Stripe upgraded and split into ${r.files} files; the planned round-trip gate passes with 0 differences. Wall ${Math.round(r.wallSeconds)} s, peak RSS ${(r.peakRssBytes / 2 ** 30).toFixed(1)} GiB (8 GiB heap cap): split ${Math.round(r.stages.split.ms / 1000)} s, tree ${Math.round(r.stages.treeFromValues.ms / 1000)} s, compareInputFromTree ${Math.round(r.stages.compareInputFromTree.ms / 1000)} s, gate ${Math.round(r.stages.gate.ms / 1000)} s (before model ${Math.round(r.gateStages.beforeModel / 1000)} s, after model ${Math.round(r.gateStages.afterModel / 1000)} s, compare ${Math.round(r.gateStages.compare / 1000)} s). The slowest stage is the after-side model of the full-copy tree: it is super-linear against GitHub (73k files: after model 5.7 s) because the heap runs near the cap (6.5 GiB with the split result, tree and assembled document resident) and GC dominates; the profile on GitHub shows GC 6%, sha256 about 9% (Hash/update/digest), childContext 2%, pointer escaping 2%. Fixes made for scale: no whole-document JSON clone in compareInputFromTree (it hit V8's max string length), incremental hashing of composite nodes, hash-consing (structurally identical nodes are one object; copies of formerly shared schemas collapse), pointerOfHash only on request. Next steps if needed: build the after model per file from TreeFile values (memoized by file) without materializing the assembled document, and release the split result before the gate.`);
  });

  it('TC-E10-19 design checks: $ref siblings (SC-012 derived promotion), conflicting siblings, operationRef conversion', () => {
    const base = (schema: unknown, extra: Record<string, unknown> = {}): Doc => ({
      openapi: '3.1.0', info: { title: 't', version: '1' },
      paths: { '/x': { get: { operationId: 'getX', responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } } } } },
      components: { schemas: { Email: { type: 'string', format: 'email' }, ...extra } },
    });
    // (a) disjoint validation sibling next to a shared type: split's derived local schema is equal after the planned promotion
    const before = base({ type: 'object', properties: { mail: { $ref: '#/components/schemas/Email', maxLength: 50 } } });
    const after = base({ type: 'object', properties: { mail: { $ref: '#/components/schemas/GetXMail' } } }, { GetXMail: { type: 'string', format: 'email', maxLength: 50 } });
    const promo: PlannedChange[] = [{ type: 'promotion', source: { file: '<input>', pointer: '/paths/~1x/get/responses/200/content/application~1json/schema/properties/mail' }, name: 'GetXMail', file: 'api/operations/getX/schemas/GetXMail.yaml' }];
    expect(runGate({ mode: 'planned', before, after, planned: promo }).differences).toEqual([]);
    // (b) overlapping sibling with a single-keyword intersection (HLD SC-012 example): folded to the stricter value
    const b2 = base({ type: 'object', properties: { mail: { $ref: '#/components/schemas/Email', maxLength: 50, minLength: 3, enum: ['a@x', 'b@x'] } } }, { Email: { type: 'string', format: 'email', maxLength: 254, minLength: 1, enum: ['c@x', 'b@x', 'a@x'] } });
    const a2 = base({ type: 'object', properties: { mail: { $ref: '#/components/schemas/GetXMail' } } }, { Email: { type: 'string', format: 'email', maxLength: 254, minLength: 1, enum: ['c@x', 'b@x', 'a@x'] }, GetXMail: { type: 'string', format: 'email', maxLength: 50, minLength: 3, enum: ['b@x', 'a@x'] } });
    expect(runGate({ mode: 'planned', before: b2, after: a2, planned: promo }).differences).toEqual([]);
    // overlapping keyword without a single-keyword intersection (two patterns): not folded, reported as its own kind
    const b2p = base({ type: 'object', properties: { mail: { $ref: '#/components/schemas/Email', pattern: '@x$' } } }, { Email: { type: 'string', pattern: '^[a-z]' } });
    const a2p = base({ type: 'object', properties: { mail: { $ref: '#/components/schemas/GetXMail' } } }, { Email: { type: 'string', pattern: '^[a-z]' }, GetXMail: { type: 'string', pattern: '@x$' } });
    const r2p = runGate({ mode: 'planned', before: b2p, after: a2p, planned: promo });
    expect(r2p.differences.find((d) => d.kind === 'ref-sibling-conflict')).toMatchObject({ key: 'pattern', before: { pointer: '/paths/~1x/get/responses/200/content/application~1json/schema/properties/mail' } });
    // soundness: an interacting sibling (additionalProperties next to a target with properties) is never merged
    const b3 = base({ $ref: '#/components/schemas/Obj', additionalProperties: false }, { Obj: { type: 'object', properties: { a: { type: 'string' } } } });
    const a3 = base({ type: 'object', properties: { a: { type: 'string' } }, additionalProperties: false }, { Obj: { type: 'object', properties: { a: { type: 'string' } } } });
    expect(runGate({ mode: 'preserve', before: b3, after: a3 }).differences.some((d) => d.kind === 'operation')).toBe(true);
    // (c) split converts Link operationRef to operationId (HLD §3.2 step 5); no planned-change type covers it
    const l1 = base({ type: 'string' }) as any;
    l1.paths['/x'].get.responses['200'].links = { self: { operationRef: '#/paths/~1x/get' } };
    const l2 = structuredClone(l1);
    l2.paths['/x'].get.responses['200'].links = { self: { operationId: 'getX' } };
    expect(runGate({ mode: 'planned', before: l1, after: l2, planned: [] }).differences).toEqual([]);
    expect(runGate({ mode: 'planned', before: l1, after: l2, planned: [{ type: 'link-operation-ref', source: { file: '<input>', pointer: '/paths/~1x/get/responses/200/links/self' }, operationRef: '#/paths/~1x/get', operationId: 'getX' }] }).differences).toEqual([]);
    // $defs has no validation effect: promoting its entries to components is invisible
    const d1 = base({ $ref: '#/components/schemas/Box' }, { Box: { type: 'object', properties: { inner: { $ref: '#/components/schemas/Box/$defs/Inner' } }, $defs: { Inner: { type: 'string' }, Unused: { type: 'integer' } } } });
    const d2 = base({ $ref: '#/components/schemas/Box' }, { Box: { type: 'object', properties: { inner: { $ref: '#/components/schemas/BoxInner' } } }, BoxInner: { type: 'string' } });
    expect(runGate({ mode: 'planned', before: d1, after: d2, planned: [{ type: 'promotion', source: { file: '<input>', pointer: '/components/schemas/Box/$defs/Inner' }, name: 'BoxInner', file: 'x' }] }).differences).toEqual([]);
    note('E-10', 'Finding (DD §6.8.3 promotion row), resolved in the model: a $ref with sibling keywords is the intersection of both (2020-12). The model merges disjoint siblings and folds overlapping keywords whose intersection is one keyword (max* → min, min* → max, required → union, enum → intersection in target order, identical values kept), so the SC-012 derived schema (HLD example: Email maxLength 254 + sibling maxLength 50 → derived maxLength 50) compares equal after the planned promotion (TC-19a/b, TC-E05-17). Keywords that interact with adjacent keywords (properties, items, unevaluated*, contains, if/then/else, discriminator) block the merge. Overlapping keywords without a single-keyword intersection (two patterns, multipleOf, format, const, type, ...) are not folded and the gate reports them as a `ref-sibling-conflict` difference: the DD must define the derived schema for these (e.g. allOf of both, or refuse the promotion with a manual finding).');
    note('E-10', 'Finding (HLD §3.2 step 5), resolved: the model normalizes a Link whose operationRef is an internal pointer to an operation into operationId of that operation (after generated-operationId planned changes), so split\'s rewrite compares equal (TC-19c, TC-E05-23). The planned-change type `link-operation-ref` was added to src/compare/types.ts as an explicit, report-only alternative and is accepted in planned and sync mode. $defs is dropped from the model (no validation effect; references into it are dereferenced first and its content does not create reference-graph edges), so promoting $defs entries to files is invisible (TC-19d, TC-E06-02/14).');
    note('E-10', 'Finding (DD §6.8.1 step 5): implicit discriminator values are taken from oneOf/anyOf members that are component references; the allOf-inheritance form (children referencing the parent through allOf) is not collected yet. The model uses the effective mapping (explicit + implicit), so making a mapping explicit is invisible and a rename that changes an implicit wire value fails both the operation hash and the discriminator fact (decision 16).');
    note('E-10', 'Finding (DD §6.8.2 step 3, counterexample and replacement): with back-references as "levels up the stack", memoizing by (schema, entryPoint) is not exact, because inside one SCC expansion a member reached by two different paths gets different stack distances; memoizing by (schema, stack) is exact but exponential (measured: 22-member SCC, 14,623 expansions, 1.3 s). A per-entry-point DFS spanning tree with discovery-index back-references is exact and linear per entry, but quadratic when many operations enter one large SCC (300-member SCC entered from 300 places: 19 s per gate). Implemented instead: one canonical table per SCC — members built once with intra-SCC refs as placeholders (shape hash + ordered reference slots), colour refinement until the partition is stable (name-independent), root = smallest colour, members numbered by DFS over the slots from the root, then built once more with {"$cycle": n} (n = canonical index); a member node hash covers its content, its index and the table hash. Exact (the table fixes the reference graph up to isomorphism), rename-invariant except when several members tie on the root colour (counted as rootTies; then only false inequality is possible, never false equality), and linear: the 300-member SCC contract builds in about 1 s and gates in about 2 s. firstDifference and the classifier pair SCC members by definition pointer, so a renumbering is not reported as a change. Proposal: replace DD §6.8.2 step 3 with this canonical-table form.');
  });

  it('TC-E10-18 measurements: model build and gate on a large synthetic contract (largest-contract proxy)', () => {
    const doc = syntheticDoc(500, 300, true);
    const { value: m, ms } = time(() => buildModel(doc));
    const d2 = clone(doc) as Doc;
    d2.components.schemas.M299.properties.name.maxLength = 99;
    const { value: r, ms: gms } = time(() => runGate({ mode: 'preserve', before: doc, after: d2 }));
    expect(r.ok).toBe(false);
    expect(gms).toBeLessThan(10000);
    measure('E-10', 'synthetic 1000 ops / 302 schemas model build ms', Math.round(ms));
    measure('E-10', 'synthetic model nodes', m.stats.nodes);
    measure('E-10', 'synthetic hash-cons hit rate', Math.round((m.stats.hashHits / m.stats.nodes) * 1000) / 1000);
    measure('E-10', 'synthetic cyclic schemas', m.stats.cyclicSchemas);
    measure('E-10', 'synthetic gate ms (two models + compare)', Math.round(gms));
    expect(m.stats.cyclicSchemas).toBe(300);
    measure('E-10', 'synthetic schema builds (each SCC member built once)', m.stats.schemaBuilds);
    measure('E-10', 'synthetic SCCs / refinement rounds / root ties', `${m.stats.sccComponents} / ${m.stats.refinementRounds} / ${m.stats.rootTies}`);
    note('E-10', 'Corpus (test/corpus) is empty in this environment; gate time is measured on a synthetic 1000-operation contract with 302 schemas, 300 of them in one strongly connected component (parent/sibling/last references), as a proxy for the largest corpus contract.');
  });
});
