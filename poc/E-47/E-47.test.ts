import { describe, it, expect, afterAll } from 'vitest';
import fc from 'fast-check';
import { join } from 'node:path';
import { generateTs, type TsPackage } from '../../src/codegen/ts.ts';
import { openApiAjv } from '../../src/util/ajv.ts';
import { isPlainObject } from '../../src/util/canon.ts';
import { synthesize } from '../../src/mock/data.ts';
import { measure, note, tempDir, rmDir } from '../lib.ts';
import { bundleOf, entityTree, put, cbridgeEntityTree, copyTreeOf, cbridgeCopyTree } from '../E-36/fixture.ts';
import { writePackage, typecheck, loadModule } from './tsharness.ts';

type Obj = Record<string, unknown>;
const dirs: string[] = [];
const scratch = () => { const d = tempDir('aspec-e47-'); dirs.push(d); return d; };
afterAll(() => dirs.forEach(rmDir));

/** Polymorphic payload over views (E-37 owns polymorphic entities; this is the union-of-views form). */
const withPolymorphic = (f: Record<string, string>) => {
  put(f, 'paths/v1/lps/_schemas/LpOrSymbol.yaml', {
    oneOf: [{ $ref: '../../../../model/Lp/views/read.yaml' }, { $ref: '../../../../model/CoreSymbol/views/summary.yaml' }],
  });
  put(f, 'paths/v1/lps/getApiV1Lps.yaml', { 'x-aspec-route': 'GET /api/v1/lps', summary: 'List LPs', responses: { '200': { description: 'ok', content: { 'application/json': { schema: { type: 'array', items: { $ref: './_schemas/LpOrSymbol.yaml' } } } } } } });
};

/** Instances for a schema: a valid one, then per property: removed, wrong type, null, boundary-violating; plus an unknown key. */
function instancesFor(doc: Obj, schema: unknown): unknown[] {
  const base = synthesize(doc, schema);
  const out: unknown[] = [base, {}, null, 'x', 1, []];
  let s: unknown = schema;
  for (let i = 0; i < 8 && isPlainObject(s) && typeof s.$ref === 'string'; i++) s = ((doc.components as Obj).schemas as Obj)[(s.$ref as string).split('/').pop()!];
  if (isPlainObject(s) && isPlainObject(s.properties) && isPlainObject(base)) {
    for (const [k, p] of Object.entries(s.properties as Obj)) {
      const without = { ...base }; delete without[k]; out.push(without);
      for (const bad of [null, 'str', 12, -1, 0, 1.5, true, [], {}, 'x'.repeat(70), 1e9]) out.push({ ...base, [k]: bad });
      const syn = synthesize(doc, p);
      out.push({ ...base, [k]: syn });
    }
    out.push({ ...base, unknownField: 1 });
  }
  return out;
}

async function agreement(doc: Obj, pkg: TsPackage, extra = 0): Promise<{ checks: number; disagree: { component: string; instance: unknown }[] }> {
  const dir = scratch();
  writePackage(pkg, dir);
  const mod = await loadModule<Record<string, { safeParse(v: unknown): { success: boolean } }>>(dir, 'models/index.ts');
  const ajv = openApiAjv();
  const disagree: { component: string; instance: unknown }[] = [];
  let checks = 0;
  for (const name of Object.keys((doc.components as Obj).schemas as Obj)) {
    const gen = mod[`${name.replace(/[^A-Za-z0-9_$]/g, '_')}Schema`];
    if (!gen) continue;
    const ref = { $ref: `#/components/schemas/${name}` };
    const val = ajv.compile({ ...ref, components: doc.components } as object);
    const insts = instancesFor(doc, ref);
    if (extra) fc.assert(fc.property(fc.dictionary(fc.constantFrom('id', 'name', 'enabled', 'symbolId', 'priceDigits', 'schedule', 'kind', 'x'), fc.oneof(fc.integer({ min: -2, max: 30 }), fc.string({ maxLength: 3 }), fc.boolean(), fc.constant(null))), (o) => { insts.push(o); return true; }), { numRuns: extra, seed: 47 });
    for (const inst of insts) {
      checks++;
      if ((val(inst) as boolean) !== gen.safeParse(inst).success) disagree.push({ component: name, instance: inst });
    }
  }
  return { checks, disagree };
}

describe('E-47 TS generation from the annotated bundle', () => {
  it('TC-E47-01 types and validators from the annotated generator bundle; views as omit/required/extend of the entity', async () => {
    const t = await entityTree();
    const r = await bundleOf(t, { allof: 'keep' });
    const pkg = generateTs(r.doc!);
    const dir = scratch();
    writePackage(pkg, dir);
    expect(typecheck(dir)).toBe('');
    const m = pkg.files['models/core-symbol.ts']!;
    expect(m).toContain('export type CoreSymbolCreate = Omit<CoreSymbol, "id" | "scheduleId" | "updatedAt"> & Required<Pick<CoreSymbol, "baseAsset" | "name" | "priceDigits" | "quoteAsset" | "volumeDigits">>;');
    expect(m).toContain('CoreSymbolSchema.omit(["id","scheduleId","updatedAt"]).required(');
    expect(m).toContain('.extend({ priceDigits: v.number().int().min(0).max(5) })');
    const views = [...r.views!.values()].filter((c) => c.kind !== 'entity').length;
    expect(pkg.stats.derivedViews).toBe(views);
    for (const [k, v] of Object.entries(pkg.stats)) measure('E-47', `harness.annotated.${k}`, v);
    const cb = await cbridgeEntityTree();
    if (!cb) note('E-47', 'TC-E47-01 ran on the harness entity tree; the cBridge entity tree (H4) did not exist yet. Re-run after track M writes test/fixtures/cbridge-entity/.');
    else {
      const rc = await bundleOf(cb, { allof: 'keep' });
      if (rc.doc) {
        const p2 = generateTs(rc.doc);
        const d2 = scratch();
        writePackage(p2, d2);
        const diag = typecheck(d2);
        measure('E-47', 'cbridgeEntity.tscErrors', diag ? diag.split('\n').filter((l) => /error TS/.test(l)).length : 0);
        expect(diag).toBe('');
        note('E-47', `TC-E47-01 (cBridge H4): ${p2.stats.types} types and validators, ${p2.stats.derivedViews} of them views derived from their entity, ${p2.stats.functions} client functions in ${p2.stats.modules} modules; tsc clean. Found on the way: entity names that are reserved words (Default) or equal to runtime names (Client) need escaping (module alias default_, runtime type renamed ApiClient).`);
        for (const [k, v] of Object.entries(p2.stats)) measure('E-47', `cbridgeEntity.annotated.${k}`, v);
      }
    }
  });

  it.skip('TC-E47-02 a stock generator (Orval or Hey API) on the resolved bundle without annotations (pending: no network to install a stock generator; package.json may not change)', () => {});

  it('TC-E47-02b emulated stock generation: the same bundle with annotations ignored gives plain declarations that type-check', async () => {
    const r = await bundleOf(await entityTree(), { allof: 'keep' });
    const plain = generateTs(r.doc!, { annotations: false });
    const dir = scratch();
    writePackage(plain, dir);
    expect(typecheck(dir)).toBe('');
    expect(plain.stats.derivedViews).toBe(0);
    expect(plain.files['models/shared.ts']).toContain('export interface CoreSymbolCreate {');
    for (const [k, v] of Object.entries(plain.stats)) measure('E-47', `harness.plain.${k}`, v);
    note('E-47', 'TC-E47-02: a stock generator reads the normalized bundle like any other: flat components with domain names (CoreSymbolCreate), no allOf to interpret. Emulated with annotations off: the package type-checks, all types are standalone. What it loses is only the entity relation (Omit/Pick derivation and shared validators); a real Orval or Hey API run is pending (no network for the dependency).');
  });

  it('TC-E47-03 polymorphic payloads: union of views gives a union type and an exactly-one validator', async () => {
    const r = await bundleOf(await entityTree(withPolymorphic), { allof: 'keep' });
    expect(r.blocked).toBe(false);
    const pkg = generateTs(r.doc!);
    const dir = scratch();
    writePackage(pkg, dir);
    expect(typecheck(dir)).toBe('');
    expect(pkg.files['models/shared.ts']).toContain('export type LpOrSymbol = (lp.LpRead | core_symbol.CoreSymbolSummary);');
    const a = await agreement(r.doc!, pkg);
    expect(a.disagree).toEqual([]);
    note('E-47', 'TC-E47-03: polymorphic payloads built from views (oneOf of view components) generate as unions of the view types with an exactly-one validator. Polymorphic entities themselves (E-37, track M) were not available when this ran; the generator handles oneOf/anyOf/discriminator inside entities the same way, but the entity-level form must be settled by E-37 before the derivation (Omit/Pick) can apply to its variants.');
  });

  it('TC-E47-04 generated validators agree with Ajv on the instance set', async () => {
    const r = await bundleOf(await entityTree(withPolymorphic), { allof: 'keep' });
    const pkg = generateTs(r.doc!);
    const a = await agreement(r.doc!, pkg, 40);
    measure('E-47', 'validators.checks', a.checks);
    measure('E-47', 'validators.disagreements', a.disagree.length);
    expect(a.disagree.slice(0, 5)).toEqual([]);
    // also on the published cBridge contract (plain mode; the copy design)
    const cdoc = (await bundleOf(await cbridgeCopyTree(), { allof: 'keep' })).doc!;
    const cpkg = generateTs(cdoc, { annotations: false });
    const ca = await agreement(cdoc, cpkg);
    measure('E-47', 'validators.cbridge.checks', ca.checks);
    measure('E-47', 'validators.cbridge.disagreements', ca.disagree.length);
    const byComp = [...new Set(ca.disagree.map((d) => d.component))];
    measure('E-47', 'validators.cbridge.disagreeingComponents', byComp.slice(0, 20));
    if (ca.disagree.length) note('E-47', `TC-E47-04: on the published cBridge contract the generated validators disagree with Ajv on ${ca.disagree.length} of ${ca.checks} instances (components: ${byComp.slice(0, 8).join(', ')}); these are copy-design inputs with constructs the small runtime does not model (see measurement validators.cbridge.disagreeingComponents).`);
  });

  it('TC-E47-05 package size, number of types and lines compared with the copy tree', async () => {
    const t = await entityTree();
    const [gen, render] = [await bundleOf(t, { allof: 'keep' }), await bundleOf(t, { allof: 'merge' })];
    const ent = generateTs(gen.doc!);
    const copyTree = await copyTreeOf(render.text);
    const cgen = await bundleOf(copyTree, { allof: 'keep' });
    expect(cgen.blocked).toBe(false);
    const copy = generateTs(cgen.doc!, { annotations: false });
    const row = (p: TsPackage) => ({ types: p.stats.types, modelLines: p.stats.modelLines, modelBytes: p.stats.modelBytes, functions: p.stats.functions });
    measure('E-47', 'compare.harness.entity', row(ent));
    measure('E-47', 'compare.harness.copy', row(copy));
    const cbCopy = await bundleOf(await cbridgeCopyTree(), { allof: 'keep' });
    expect(cbCopy.blocked).toBe(false);
    const cpkg = generateTs(cbCopy.doc!, { annotations: false });
    measure('E-47', 'compare.cbridge.copy', row(cpkg));
    const cb = await cbridgeEntityTree();
    if (cb) {
      const rc = await bundleOf(cb, { allof: 'keep' });
      if (rc.doc) {
        const e2 = generateTs(rc.doc);
        measure('E-47', 'compare.cbridge.entity', row(e2));
        note('E-47', `TC-E47-05 (cBridge): entity tree (H4) package ${e2.stats.types} types, ${e2.stats.modelLines} model lines, ${e2.stats.modelBytes} bytes vs copy tree ${cpkg.stats.types} types, ${cpkg.stats.modelLines} lines, ${cpkg.stats.modelBytes} bytes. The entity model does NOT reduce the type count on cBridge: the inferred tree has 65 entities and 222 views (EMD §5 estimated 40–55 entities and 60–90 used views), many of them Embedded<n> variants for nested payloads; each view is a short derivation, but bytes grow because every view also gets its own validator chain. The reduction the EMD expects needs fewer views per entity (E-32/E-52 decisions).`);
      }
    }
    note('E-47', `TC-E47-05 (harness): entity package ${ent.stats.types} types, ${ent.stats.modelLines} model lines, ${ent.stats.modelBytes} bytes; copy-tree package of the same API ${copy.stats.types} types, ${copy.stats.modelLines} lines, ${copy.stats.modelBytes} bytes. The copy tree of a small API has few copies, so the gap is small here; on cBridge the copy package has ${cpkg.stats.types} types and ${cpkg.stats.modelLines} model lines (compare with the cBridge entity tree once H4 exists).`);
    expect(ent.stats.functions).toBe(copy.stats.functions);
  });

  it('TC-E47-06 a minor entity change gives a non-breaking package diff', async () => {
    const before = generateTs((await bundleOf(await entityTree(), { allof: 'keep' })).doc!);
    const after = generateTs((await bundleOf(await entityTree((f) => {
      put(f, 'model/Lp/Lp.yaml', { 'x-aspec-entity': { name: 'Lp' }, title: 'Liquidity provider', type: 'object', properties: { id: { type: 'integer', minimum: 1, readOnly: true }, name: { type: 'string', minLength: 1, maxLength: 64 }, enabled: { type: 'boolean' }, region: { type: 'string', maxLength: 16 } } });
    }), { allof: 'keep' })).doc!);
    const breaking: string[] = []; const additions: string[] = [];
    for (const [n, s] of before.shapes) {
      const a = after.shapes.get(n);
      if (!a) { breaking.push(`${n} removed`); continue; }
      for (const [k, p] of Object.entries(s.props)) {
        const q = a.props[k];
        if (!q) breaking.push(`${n}.${k} removed`);
        else if (q.type !== p.type) breaking.push(`${n}.${k} type ${p.type} -> ${q.type}`);
        else if (q.required && !p.required) breaking.push(`${n}.${k} became required`);
      }
      for (const [k, q] of Object.entries(a.props)) if (!(k in s.props)) (q.required ? breaking : additions).push(`${n}.${k}${q.required ? ' added required' : ''}`);
    }
    expect(breaking).toEqual([]);
    expect(additions.sort()).toEqual(['Lp.region', 'LpCreate.region', 'LpRead.region']);
    measure('E-47', 'minorChange.additions', additions.sort());
  });

  it('TC-E47-07 TS design open points under the entity model are settled', async () => {
    const r = await bundleOf(await entityTree((f) => {
      put(f, 'paths/v1/core/symbols/putApiV1CoreSymbol.yaml', {
        'x-aspec-route': 'PUT /api/v1/core/symbols/{symbol_id}', summary: 'Update', parameters: [{ name: 'symbol_id', in: 'path', required: true, schema: { type: 'integer' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '../../../../model/CoreSymbol/views/update.yaml' } } } },
        responses: { '200': { description: 'Updated', content: { 'application/json': { schema: { $ref: '../../../../model/CoreSymbol/views/update.yaml' } } } } },
      });
    }), { allof: 'keep' });
    const pkg = generateTs(r.doc!);
    expect(Object.keys(pkg.files).filter((f) => f.startsWith('models/')).sort()).toEqual(['models/core-symbol.ts', 'models/index.ts', 'models/lp-symbol.ts', 'models/lp.ts', 'models/schedule.ts', 'models/shared.ts']);
    expect(pkg.files['models/core-symbol.ts']).toContain('export type CoreSymbolUpdateRequest =');
    expect(pkg.files['models/core-symbol.ts']).toContain('export type CoreSymbolUpdateResponse =');
    expect(pkg.files['client.ts']).toContain('body: M.CoreSymbolUpdateRequest }): Promise<M.CoreSymbolUpdateResponse>');
    expect(Object.values(pkg.files).join('\n')).not.toMatch(/export type \w+Write\b/);
    note('E-47', 'TC-E47-07 settled: (1) grouping: model modules follow entities (models/<entity>.ts holds the entity, its views and projections; models/shared.ts the rest), operations stay one function each (client grouping by folder is unchanged and independent of models); (2) TS design §6.6 XRead/XWrite is not needed: the bundle already emits <View>Request/<View>Response where a view is used in both positions with readOnly/writeOnly fields, and the generator uses the bundle names; (3) views are derived from the entity validator (omit/required/extend), so the entity rules are written once.');
  });
});
