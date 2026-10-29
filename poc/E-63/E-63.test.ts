import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { canonicalJson } from '../../src/util/canon.ts';
import { stateToFiles, cloneState } from '../../src/change/state.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { orderValue } from '../../src/normalize/order.ts';
import {
  compile, replayNormalized, invertPrims, applyChangePrims, diffPrims, overlayTargets, mergePatchToJsonPatch, toSelectorPointer, idPathToPointer,
  parseMigration, serializeMigration, buildPreview, migrateCheck, applyPending, readApplied, evalJsonPath, treeDigest, OPS,
} from '../../src/migrate/index.ts';
import type { Change } from '../../src/migrate/types.ts';
import { measure, note } from '../lib.ts';
import { entityWs, loadState, pendingOnHead } from './fixture.ts';

const E = 'E-63';
const ch = (id: string, op: string, args: Record<string, unknown>): Change => ({ id, op, args });

/** Four formats of the same change. */
const SETS: { name: string; forms: Record<string, Change> }[] = [
  {
    name: 'add entity field',
    forms: {
      semantic: ch('c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 } }),
      jsonPatch: ch('c1', 'jsonPatch', { file: 'model/CoreSymbol/CoreSymbol.yaml', ops: [{ op: 'add', path: '/properties/description', value: { type: 'string', maxLength: 512 } }] }),
      mergePatch: ch('c1', 'mergePatch', { file: 'model/CoreSymbol/CoreSymbol.yaml', patch: { properties: { description: { type: 'string', maxLength: 512 } } } }),
      overlay: ch('c1', 'overlay', { actions: [{ target: '$.components.schemas.CoreSymbol.properties', update: { description: { type: 'string', maxLength: 512 } } }] }),
    },
  },
  {
    name: 'tighten a field constraint',
    forms: {
      semantic: ch('c1', 'tightenField', { entity: 'CoreSymbol', field: 'name', set: { maxLength: 32 } }),
      jsonPatch: ch('c1', 'jsonPatch', { file: 'model/CoreSymbol/CoreSymbol.yaml', ops: [{ op: 'test', path: '/properties/name/maxLength', value: 64 }, { op: 'replace', path: '/properties/name/maxLength', value: 32 }] }),
      mergePatch: ch('c1', 'mergePatch', { file: 'model/CoreSymbol/CoreSymbol.yaml', patch: { properties: { name: { maxLength: 32 } } } }),
      overlay: ch('c1', 'overlay', { actions: [{ target: "$.components.schemas['CoreSymbol'].properties.name", update: { maxLength: 32 } }] }),
    },
  },
  {
    name: 'endpoint parameter maximum',
    forms: {
      semantic: ch('c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ changeParameter: { in: 'query', name: 'limit', set: { schema: { maximum: 100 } } } }] }),
      jsonPatch: ch('c1', 'jsonPatch', { file: 'paths/v1/core/symbols/getApiV1CoreSymbols.yaml', ops: [{ op: 'test', path: '/parameters/@[in=query,name=limit]/schema/maximum', value: 1000 }, { op: 'replace', path: '/parameters/@[in=query,name=limit]/schema/maximum', value: 100 }] }),
      mergePatch: ch('c1', 'mergePatch', { file: 'paths/v1/core/symbols/getApiV1CoreSymbols.yaml', patch: { parameters: [
        { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100 } }, { name: 'search', in: 'query', schema: { type: 'string' } },
        { name: 'skip', in: 'query', schema: { type: 'integer', minimum: 0 } }, { name: 'sort', in: 'query', schema: { type: 'string' } },
      ] } }),
      overlay: ch('c1', 'overlay', { actions: [{ target: "$.paths['/api/v1/core/symbols'].get.parameters[?(@.name == 'limit')].schema", update: { maximum: 100 } }] }),
    },
  },
  {
    name: 'endpoint summary',
    forms: {
      semantic: ch('c1', 'changeEndpoint', { endpoint: 'GET /api/v1/schedules', ops: [{ setSummary: 'List trading schedules' }] }),
      jsonPatch: ch('c1', 'jsonPatch', { file: 'paths/v1/schedules/getApiV1Schedules.yaml', ops: [{ op: 'replace', path: '/summary', value: 'List trading schedules' }] }),
      mergePatch: ch('c1', 'mergePatch', { file: 'paths/v1/schedules/getApiV1Schedules.yaml', patch: { summary: 'List trading schedules' } }),
      overlay: ch('c1', 'overlay', { actions: [{ target: "$.paths['/api/v1/schedules'].get", update: { summary: 'List trading schedules' } }] }),
    },
  },
  {
    name: 'enum value added',
    forms: {
      semantic: ch('c1', 'addEnumValue', { enum: 'SymbolGroupKind', value: 'indices' }),
      jsonPatch: ch('c1', 'jsonPatch', { file: 'shared/enums/SymbolGroupKind.yaml', ops: [{ op: 'add', path: '/enum/-', value: 'indices' }] }),
      mergePatch: ch('c1', 'mergePatch', { file: 'shared/enums/SymbolGroupKind.yaml', patch: { enum: ['fx', 'metals', 'crypto', 'indices'] } }),
      overlay: ch('c1', 'overlay', { actions: [{ target: '$.components.schemas.SymbolGroupKind.enum', update: ['indices'] }] }),
    },
  },
];

describe('E-63 migration change model and formats', () => {
  it('TC-E63-01 semantic operations normalize to identity primitives and apply', async () => {
    const ws = await entityWs();
    const base = await loadState(ws);
    const r = await compile(base, [ch('c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string', maxLength: 512 } }), ch('c2', 'requireField', { view: 'CoreSymbol/read', field: 'description' })]);
    expect(r.failures).toEqual([]);
    expect(r.changes[0]!.prims).toEqual([{ file: 'model/CoreSymbol/CoreSymbol.yaml', path: 'properties/description', op: 'add', after: { type: 'string', maxLength: 512 } }]);
    // view override member addressed by position, not by content hash
    expect(r.changes[1]!.prims.map((p) => p.path)).toEqual(['allOf[i:1]/required[v:"description"]']);
    measure(E, 'catalogue_operations', OPS.size);
  });

  it('TC-E63-02 JSON Patch identity selectors resolve, positional paths are rewritten to selectors and survive reordering', async () => {
    const ws = await entityWs();
    const base = await loadState(ws);
    const file = 'paths/v1/core/symbols/getApiV1CoreSymbols.yaml';
    const v = base.files.get(file)!.value;
    expect(toSelectorPointer(v, 'Operation', '/parameters/0/schema/maximum')).toBe('/parameters/@[in=query,name=limit]/schema/maximum');
    const positional = ch('c1', 'jsonPatch', { file, ops: [{ op: 'replace', path: '/parameters/0/schema/maximum', value: 100 }] });
    const r = await compile(base, [positional]);
    expect((r.changes[0]!.args.ops as { path: string }[])[0]!.path).toBe('/parameters/@[in=query,name=limit]/schema/maximum');
    // another migration reorders the array: the normalized (selector) patch still hits `limit`
    const reordered = cloneState(base);
    const op = reordered.files.get(file)!.value as { parameters: unknown[] };
    op.parameters = [...op.parameters].reverse();
    const r2 = await compile(reordered, [{ ...positional, args: r.changes[0]!.args }]);
    expect(r2.failures).toEqual([]);
    expect((r2.state.files.get(file)!.value as { parameters: { name: string; schema: { maximum?: number } }[] }).parameters.find((p) => p.name === 'limit')!.schema.maximum).toBe(100);
    // the raw positional path on the reordered array would have hit another parameter
    const r3 = await compile(reordered, [positional]);
    expect((r3.state.files.get(file)!.value as { parameters: { name: string; schema: { maximum?: number } }[] }).parameters.find((p) => p.name === 'limit')!.schema.maximum).toBe(1000);
    expect(idPathToPointer(v, 'Operation', 'parameters[query:limit]/schema')).toBe('/parameters/@[in=query,name=limit]/schema');
  });

  it('TC-E63-03 Merge Patch is normalized to JSON Patch with test against the base value', async () => {
    const ws = await entityWs();
    const base = await loadState(ws);
    const v = base.files.get('model/CoreSymbol/CoreSymbol.yaml')!.value;
    const ops = mergePatchToJsonPatch(v, { title: 'Symbol', properties: { name: { maxLength: 32 }, updatedAt: null } });
    expect(ops).toEqual([
      { op: 'test', path: '/title', value: 'Core symbol' }, { op: 'replace', path: '/title', value: 'Symbol' },
      { op: 'test', path: '/properties/name/maxLength', value: 64 }, { op: 'replace', path: '/properties/name/maxLength', value: 32 },
      { op: 'test', path: '/properties/updatedAt', value: { type: 'integer', format: 'int64', readOnly: true, description: 'Unix time' } }, { op: 'remove', path: '/properties/updatedAt' },
    ]);
  });

  it('TC-E63-04 Overlay targets map to tree elements through the origin index', async () => {
    const ws = await entityWs();
    const base = await loadState(ws);
    const t = await overlayTargets(base, [
      { target: '$.components.schemas.CoreSymbol.properties.name' },
      { target: "$.paths['/api/v1/core/symbols'].get.parameters[?(@.name == 'limit')]" },
      { target: '$.components.schemas.CoreSymbolRead' },
    ]);
    expect(t.map((x) => `${x.file}${x.filePointer}`)).toEqual([
      'model/CoreSymbol/CoreSymbol.yaml/properties/name',
      'paths/v1/core/symbols/getApiV1CoreSymbols.yaml/parameters/0',
      'model/CoreSymbol/views/read.yaml',
    ]);
    expect(evalJsonPath({ a: [{ k: 1 }, { k: 2 }] }, '$.a[?(@.k == 2)]')).toEqual(['/a/1']);
    expect(evalJsonPath({ a: { b: { c: 1 } }, x: { c: 2 } }, '$..c')).toEqual(['/a/b/c', '/x/c']);
  });

  it('TC-E63-05 equivalent migrations in the four formats normalize to the same primitives and byte-identical trees', async () => {
    const ws = await entityWs();
    const base = await loadState(ws);
    let identical = 0;
    for (const set of SETS) {
      const outs: Record<string, { prims: string; bytes: string }> = {};
      for (const [fmt, c] of Object.entries(set.forms)) {
        const r = await compile(base, [c]);
        expect(r.failures, `${set.name} / ${fmt}`).toEqual([]);
        outs[fmt] = { prims: canonicalJson(r.changes[0]!.prims), bytes: canonicalJson(stateToFiles(r.state)) };
      }
      const ref = outs.semantic!;
      for (const [fmt, o] of Object.entries(outs)) {
        expect(o.prims, `${set.name}: ${fmt} primitives`).toBe(ref.prims);
        expect(o.bytes, `${set.name}: ${fmt} bytes`).toBe(ref.bytes);
      }
      identical++;
    }
    measure(E, 'equivalence_sets', SETS.length);
    measure(E, 'equivalence_sets_identical', identical);
    note(E, `KILL-CRITERION: not met (formats normalize to one change model without losing changes): ${identical}/${SETS.length} equivalence sets (field add, constraint tighten, endpoint parameter, summary, enum value) give identical primitives and byte-identical trees in semantic, JSON Patch, Merge Patch and Overlay form.`);
    note(E, 'Normalization by value difference makes the formats converge: a Merge Patch that replaces the whole parameters array still normalizes to one element-level replace, because the change model is the identity-path difference of the file before and after, not the authored operation list.');
  });

  it('TC-E63-06 the applied file keeps the author form and the normalized form; replay from normalized is exact', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-1', 'four formats', [
      ['c1', 'addField', { entity: 'CoreSymbol', field: 'description', schema: { type: 'string' } }],
      ['c2', 'jsonPatch', { file: 'paths/v1/core/symbols/getApiV1CoreSymbols.yaml', ops: [{ op: 'replace', path: '/parameters/0/schema/maximum', value: 100 }] }],
      ['c3', 'mergePatch', { file: 'paths/v1/schedules/getApiV1Schedules.yaml', patch: { summary: 'Schedules' } }],
      ['c4', 'overlay', { actions: [{ target: '$.components.schemas.Lp.properties.name', update: { maxLength: 32 } }] }],
    ]);
    const before = await loadState(ws);
    const rep = await applyPending(ws, { check: false });
    expect(rep.applied.length).toBe(1);
    const m = readApplied(ws, '000002')!;
    expect(m.changes.map((c) => c.op)).toEqual(['addField', 'jsonPatch', 'mergePatch', 'overlay']);
    expect(m.normalized!.map((c) => c.prims.length)).toEqual([1, 1, 1, 1]);
    // positional path stored with its identity selector
    expect(JSON.stringify(m.normalized![1]!.args)).toContain('@[in=query,name=limit]');
    const s = cloneState(before);
    expect(replayNormalized(s, m.normalized!).ok).toBe(true);
    applyChangePrims(s, m.derived!, { check: true });
    expect(treeDigest(s)).toBe(treeDigest(await loadState(ws)));
  });

  it('TC-E63-07 a change that cannot be attributed to tree elements is refused (MI-001/MI-003)', async () => {
    const ws = await entityWs();
    const base = await loadState(ws);
    const r1 = await compile(base, [ch('c1', 'overlay', { actions: [{ target: "$.paths['/api/v1/core/symbols'].get.operationId", update: 'x' }] })]);
    expect(r1.failures[0]!.code).toBe('unsupported');
    const r2 = await compile(base, [ch('c1', 'renameColumn', { x: 1 })]);
    expect(r2.failures[0]!.code).toBe('unknown-op');
    const r3 = await compile(base, [ch('c1', 'overlay', { actions: [{ target: '$.components.schemas.Nope', update: {} }] })]);
    expect(r3.failures[0]!.code).toBe('missing');
    pendingOnHead(ws, 'LB-2', 'bad', [['c1', 'renameColumn', { x: 1 }]]);
    const c = await migrateCheck(ws, { rules: { check: false, breaking: false, examples: false } });
    expect(c.findings.map((f) => f.rule)).toContain('MI-001');
    expect(c.findings.find((f) => f.rule === 'MI-001')!.identityPath).toBe('c1');
  });

  it('TC-E63-08 low-level edits are checked against the file kind: rule findings on the result map to the change', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-3', 'break an operation', [
      ['c1', 'addField', { entity: 'Lp', field: 'region', schema: { type: 'string' } }],
      ['c2', 'jsonPatch', { file: 'paths/v1/lps/getApiV1Lps.yaml', ops: [{ op: 'replace', path: '/responses/200/content/application~1json/schema/items/$ref', value: '../../../model/Lp/views/nope.yaml' }] }],
    ]);
    const c = await migrateCheck(ws, { rules: { breaking: false, examples: false } });
    const mi5 = c.findings.filter((f) => f.rule === 'MI-005');
    expect(mi5.length).toBeGreaterThan(0);
    expect(mi5.every((f) => f.identityPath === 'c2')).toBe(true);
    expect(c.findings.some((f) => f.rule === 'MI-012' && f.identityPath === 'c2')).toBe(true);
  });

  it('TC-E63-09 an Overlay target inside an entity reports its reach in the preview', async () => {
    const ws = await entityWs();
    pendingOnHead(ws, 'LB-4', 'overlay reach', [['c1', 'overlay', { actions: [{ target: '$.components.schemas.CoreSymbol.properties.name', update: { maxLength: 128 } }] }]]);
    const pv = await buildPreview(ws);
    const item = pv.report.changes[0]!;
    expect(item.lowLevel).toBe(true);
    expect(item.files).toEqual(['model/CoreSymbol/CoreSymbol.yaml']);
    expect(item.reach.length).toBeGreaterThanOrEqual(6);
    expect(item.elements![0]!.pointer).toBe('/properties/name/maxLength');
    measure(E, 'overlay_reach_endpoints', item.reach.length);
    note(E, `An Overlay target on one entity property (one line in the migration) reaches ${item.reach.length} endpoints; the preview lists the reach per change (T3) and shows the low-level change as a before/after of the element (T4).`);
  });

  it('TC-E63-10 every change knows its inverse: inverted primitives restore the base exactly, for every format', async () => {
    const ws = await entityWs();
    const base = await loadState(ws);
    for (const set of SETS) for (const [fmt, c] of Object.entries(set.forms)) {
      const r = await compile(base, [c]);
      const s = cloneState(r.state);
      expect(applyChangePrims(s, invertPrims(r.changes[0]!.prims), { check: true }), `${set.name} ${fmt}`).toEqual([]);
      expect(treeDigest(s)).toBe(treeDigest(base));
    }
  });

  it('TC-E63-11 property: applying diffPrims(a, b) to a reproduces b byte for byte, and the inverse restores a (random schema and operation values)', () => {
    const key = fc.constantFrom('a', 'b', 'c', 'type', 'description', 'maxLength', 'x-k');
    const leaf = fc.oneof(fc.integer({ min: 0, max: 5 }), fc.constantFrom('s', 't'), fc.boolean());
    const val = fc.letrec((tie) => ({
      v: fc.oneof({ depthSize: 'small' }, leaf, fc.dictionary(key, tie('v'), { maxKeys: 4 }), fc.array(tie('v'), { maxLength: 3 })),
    })).v;
    const params = fc.array(fc.record({ name: fc.constantFrom('limit', 'skip', 'sort', 'q'), in: fc.constantFrom('query', 'header'), schema: fc.record({ maximum: fc.integer({ min: 1, max: 9 }) }) }), { maxLength: 4 })
      .map((ps) => ps.filter((p, i) => ps.findIndex((q) => q.name === p.name && q.in === p.in) === i));
    const op = fc.record({ summary: fc.constantFrom('a', 'b'), parameters: params, 'x-ext': val });
    const schema = fc.record({ type: fc.constant('object'), properties: fc.dictionary(key, val, { maxKeys: 4 }), allOf: fc.array(fc.dictionary(key, val, { maxKeys: 2 }), { maxLength: 3 }), enum: fc.uniqueArray(fc.constantFrom('x', 'y', 'z'), { maxLength: 3 }) });
    let runs = 0;
    for (const [ctx, arb] of [['Operation', op], ['Schema', schema], ['Opaque', val]] as const) {
      fc.assert(fc.property(arb, arb, (a0, b0) => {
        runs++;
        // states are kept in canonical order (the serializer's), as loadState and every apply leave them
        const a = orderValue(a0, ctx), b = orderValue(b0, ctx);
        const s = { root: '', manifest: {} as never, files: new Map([['f.yaml', { kind: (ctx === 'Operation' ? 'operation' : ctx === 'Schema' ? 'local-schema' : 'entity-examples') as never, value: a }]]) };
        const prims = diffPrims('f.yaml', a, b, ctx);
        if (applyChangePrims(s as never, prims, { check: true }).length) return false;
        if (serializeValue(s.files.get('f.yaml')!.value, ctx) !== serializeValue(b, ctx)) return false;
        // and the inverse restores a exactly
        if (applyChangePrims(s as never, invertPrims(prims), { check: true }).length) return false;
        return JSON.stringify(s.files.get('f.yaml')!.value) === JSON.stringify(a);
      }), { numRuns: 300, seed: 63 });
    }
    measure(E, 'roundtrip_property_runs', runs);
  });

  it('TC-E63-12 normalization and the migration file are deterministic', async () => {
    const ws = await entityWs();
    const base = await loadState(ws);
    const all = SETS.flatMap((s) => Object.values(s.forms)).map((c, i) => ({ ...c, id: `c${i + 1}` }));
    // apply the summary/enum/parameter sets once each (formats of one set conflict with each other)
    const pick = [all[0]!, all[5]!, all[10]!, all[13]!, all[16]!];
    const a = await compile(base, pick);
    const b = await compile(base, pick);
    expect(canonicalJson(a.changes)).toBe(canonicalJson(b.changes));
    expect(treeDigest(a.state)).toBe(treeDigest(b.state));
    const m = { migration: 'LB-5-x', ticket: 'LB-5', title: 'x', base: '000001', changes: pick };
    const t1 = serializeMigration(m);
    expect(serializeMigration(parseMigration(t1).migration!)).toBe(t1);
  });
});
