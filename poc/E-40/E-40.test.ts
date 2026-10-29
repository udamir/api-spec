import { describe, it, expect } from 'vitest';
import { measure, note } from '../lib.ts';
import { runCheck, defaultRegistry } from '../../src/lint/check.ts';
import { planFixes } from '../../src/lint/fix.ts';
import { materialize } from '../../src/txn/plan.ts';
import { applyPatchToText } from '../../src/txn/astPatch.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { bundleTree } from '../../src/bundle/bundle.ts';
import { lookupSourceMap } from '../../src/bundle/sourcemap.ts';
import { codesFor } from '../../src/lint/engines/ruleMap.ts';
import { ME_TEMPLATES, MODEL_RULES } from '../../src/lint/rules/model.ts';
import { CC_TEMPLATES } from '../../src/lint/rules/change.ts';
import type { Finding } from '../../src/report/types.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { runCli } from '../E-13/helpers.ts';
import { edit, P, put, treeOf, wideFiles, type Files } from '../E-54/wlib.ts';

const E = 'E-40';
const all: Finding[] = [];
async function me(f: Files, rules?: string[]) {
  const r = await runCheck(await treeOf(f), { engine: 'none', ...(rules ? { rules } : {}) });
  all.push(...r.findings);
  return r.findings.filter((x) => x.rule.startsWith('ME-'));
}
const tpl = (fs: Finding[]) => fs.map((x) => `${x.rule}:${x.message.template}`).sort();
const coreRead = '../../../../model/CoreSymbol/views/read.yaml';

describe('E-40 ME rule catalogue and lint integration', () => {
  it('TC-E40-01 ME-004: a view loosens an entity bound; the safe patch equals fix --write', async () => {
    const f = edit(wideFiles(), P.coreCreate, (v) => { v.allOf[1].properties.priceDigits = { maximum: 30 }; return v; });
    const fs = await me(f, ['ME-004']);
    expect(tpl(fs)).toEqual(['ME-004:loosen']);
    expect(fs[0]!.location).toMatchObject({ file: P.coreCreate, pointer: '/allOf/1/properties/priceDigits/maximum' });
    expect(fs[0]!.remediation.fixability).toBe('safe');
    const viaPatch = applyPatchToText(f[P.coreCreate]!, rootContextForKind('entity-view'), fs[0]!.remediation.patch!);
    const t = await treeOf(f);
    const plans = await planFixes(t, { only: ['ME-004'] }, { engine: 'none' });
    const viaFix = (await materialize(t, t.store, plans.plans.flatMap((p) => p.edits))).get(P.coreCreate);
    expect(viaFix).toBe(viaPatch);
    expect(await me({ ...f, [P.coreCreate]: viaPatch }, ['ME-004'])).toEqual([]);
    // negative: a tightening; boundary: the same bound
    expect(await me(wideFiles(), ['ME-004'])).toEqual([]);
    expect(await me(edit(wideFiles(), P.coreCreate, (v) => { v.allOf[1].properties.priceDigits = { maximum: 20 }; return v; }), ['ME-004'])).toEqual([]);
  });

  it('TC-E40-02 ME-004: a type change, a wider enum and a loosening endpoint override', async () => {
    let f = edit(wideFiles(), P.coreUpdate, (v) => { v.allOf[1].properties.volumeDigits = { type: 'string' }; v.allOf[1].properties.name = { minLength: 0 }; return v; });
    f = edit(f, P.get, (v) => { v.responses['200'].content['application/json'].schema = { allOf: [{ $ref: coreRead }, { properties: { baseAsset: { maxLength: 128 } } }] }; return v; });
    const fs = await me(f, ['ME-004']);
    expect(fs.map((x) => [x.message.template, (x.actual as { keyword: string }).keyword, x.location.file]).sort()).toEqual([
      ['loosen', 'maxLength', P.get], ['loosen', 'minLength', P.coreUpdate], ['type-change', 'type', P.coreUpdate],
    ].sort());
    expect(fs.find((x) => x.message.template === 'type-change')!.remediation.fixability).toBe('manual');
  });

  it('TC-E40-03 ME-005: two endpoints with the same inline projection; one endpoint is fine', async () => {
    const proj = { allOf: [{ $ref: coreRead }, { properties: { schedule: false } }] };
    const one = edit(wideFiles(), P.get, (v) => { v.responses['200'].content['application/json'].schema = proj; return v; });
    expect(await me(one, ['ME-005'])).toEqual([]);
    const two = edit(one, P.putOp, (v) => { v.responses['200'].content['application/json'].schema = proj; return v; });
    const fs = await me(two, ['ME-005']);
    expect(fs.map((x) => x.location.file).sort()).toEqual([P.get, P.putOp].sort());
    expect(fs[0]!.remediation.command).toBe('aspec new view CoreSymbol <name>');
  });

  it('TC-E40-04 ME-006: a folder-local payload with the fields of a view (information)', async () => {
    const same = put(wideFiles(), 'api/paths/v1/core/symbols/_schemas/SymbolRef.yaml', { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } });
    const fs = await me(same, ['ME-006']);
    expect(fs.map((x) => [x.level, x.expected])).toEqual([['I', { view: 'CoreSymbolSummary' }]]);
    const other = put(wideFiles(), 'api/paths/v1/core/symbols/_schemas/SymbolRef.yaml', { type: 'object', properties: { id: { type: 'integer' }, code: { type: 'string' } } });
    expect(await me(other, ['ME-006'])).toEqual([]);
  });

  it('TC-E40-05 ME-007: required but excluded (conditional patch), required but undefined', async () => {
    let f = edit(wideFiles(), P.coreSummary, (v) => { v.allOf[1].required.push('baseAsset'); return v; });
    f = edit(f, P.coreRead, (v) => { v.allOf[1].required.push('colour'); return v; });
    const fs = await me(f, ['ME-007']);
    expect(tpl(fs)).toEqual(['ME-007:required-excluded', 'ME-007:required-undefined']);
    const ex = fs.find((x) => x.message.template === 'required-excluded')!;
    const fixed = { ...f, [P.coreSummary]: applyPatchToText(f[P.coreSummary]!, rootContextForKind('entity-view'), ex.remediation.patch!) };
    expect(tpl(await me(fixed, ['ME-007']))).toEqual(['ME-007:required-undefined']);
  });

  it('TC-E40-06 ME-007: readOnly required in a request view, writeOnly required in a response view; boundary: id in a response view', async () => {
    let f = edit(wideFiles(), P.coreCreate, (v) => { v.allOf[1].required.push('updatedAt'); return v; });
    f = edit(f, P.core, (v) => { v.properties.secret = { type: 'string', writeOnly: true }; return v; });
    f = edit(f, P.coreRead, (v) => { v.allOf[1].required.push('secret'); return v; });
    const fs = await me(f, ['ME-007']);
    expect(tpl(fs)).toEqual(['ME-007:readonly-in-request', 'ME-007:writeonly-in-response']);
    expect(await me(wideFiles(), ['ME-007'])).toEqual([]); // the read view requires id (readOnly) and is response-only
  });

  it('TC-E40-07 ME-008: an entity with required, an entity embedding a view', async () => {
    let f = edit(wideFiles(), P.lp, (v) => { v.required = ['name']; return v; });
    f = edit(f, P.lpSymbol, (v) => { v.properties.symbol = { $ref: '../CoreSymbol/views/summary.yaml' }; return v; });
    const fs = await me(f, ['ME-008']);
    expect(tpl(fs)).toEqual(['ME-008:entity-embeds', 'ME-008:entity-required']);
  });

  it('TC-E40-08 ME-008: an operation referencing an entity directly; the view choices fix it', async () => {
    const f = edit(wideFiles(), P.get, (v) => { v.responses['200'].content['application/json'].schema.$ref = '../../../../model/CoreSymbol/CoreSymbol.yaml'; return v; });
    const fs = await me(f, ['ME-008']);
    expect(tpl(fs)).toEqual(['ME-008:direct-entity-ref']);
    const choices = fs[0]!.remediation.choices!;
    expect(choices.map((c) => c.label)).toEqual(['CoreSymbolCreate', 'CoreSymbolRead', 'CoreSymbolSummary', 'CoreSymbolUpdate']);
    const read = choices.find((c) => c.label === 'CoreSymbolRead')!;
    const fixed = { ...f, [P.get]: applyPatchToText(f[P.get]!, rootContextForKind('operation'), read.patch!) };
    expect(fixed[P.get]).toBe(wideFiles()[P.get]);
  });

  it('TC-E40-09 ME-009: false outside a view or override property is an error; additionalProperties false is not', async () => {
    let f = edit(wideFiles(), P.lp, (v) => { v.properties.enabled = false; return v; });
    f = edit(f, P.lps, (v) => { v.responses['200'].content['application/json'].schema = { type: 'array', items: false }; return v; });
    f = edit(f, P.error, (v) => { v.additionalProperties = false; return v; });
    const fs = await me(f, ['ME-009']);
    expect(fs.map((x) => [x.location.file, x.location.pointer]).sort()).toEqual([
      [P.lp, '/properties/enabled'], [P.lps, '/responses/200/content/application~1json/schema/items'],
    ].sort());
    // allowed: exclusions in views and in an endpoint override
    const ok = edit(wideFiles(), P.get, (v) => { v.responses['200'].content['application/json'].schema = { allOf: [{ $ref: coreRead }, { properties: { schedule: false } }] }; return v; });
    expect(await me(ok, ['ME-009'])).toEqual([]);
  });

  it('TC-E40-10 ME-010: a view adds a scalar field (warning); an embedded view is fine', async () => {
    const f = edit(wideFiles(), P.coreRead, (v) => { v.allOf[1].properties.colour = { type: 'string' }; return v; });
    const fs = await me(f, ['ME-010']);
    expect(fs.map((x) => [x.level, x.actual])).toEqual([['W', 'colour']]);
    expect(await me(wideFiles(), ['ME-010'])).toEqual([]); // `schedule` embeds Schedule/summary
  });

  it('TC-E40-11 ME-011: a closed view keeping a field the entity does not define', async () => {
    const closed = put(wideFiles(), 'api/model/CoreSymbol/views/brief.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'name'], properties: { id: {}, name: {}, code: { type: 'string' } }, unevaluatedProperties: false }] });
    const fs = await me(closed, ['ME-011']);
    expect(fs.map((x) => [x.message.template, x.actual])).toEqual([['closed-unknown-field', 'code']]);
    const ok = put(wideFiles(), 'api/model/CoreSymbol/views/brief.yaml', { allOf: [{ $ref: '../CoreSymbol.yaml' }, { required: ['id', 'name'], properties: { id: {}, name: {} }, unevaluatedProperties: false }] });
    expect(await me(ok, ['ME-011'])).toEqual([]);
  });

  it('TC-E40-12 IS-001/IS-002: operations and _schemas/ may reference model/*/views/; a direct entity reference is ME-008', async () => {
    const r = await runCheck(await treeOf(wideFiles()), { engine: 'none' });
    expect(r.findings.filter((x) => x.rule.startsWith('IS-'))).toEqual([]);
    const env = edit(wideFiles(), P.envelope, (v) => { v.properties.symbols.items.$ref = '../../../../../model/CoreSymbol/CoreSymbol.yaml'; return v; });
    const r2 = await runCheck(await treeOf(env), { engine: 'none' });
    expect(r2.findings.filter((x) => x.rule.startsWith('IS-'))).toEqual([]);
    expect(tpl(r2.findings.filter((x) => x.rule === 'ME-008'))).toEqual(['ME-008:direct-entity-ref']);
    // no ME or CC finding on a v1.8 tree
    const v18 = await runCheck(await treeOf(sampleTreeFiles()), { engine: 'none' });
    expect(v18.findings.filter((x) => x.rule.startsWith('ME-') || x.rule.startsWith('CC-'))).toEqual([]);
  });

  it('TC-E40-13 Redocly and Spectral accept boolean false property schemas on the raw tree and on the bundle', async () => {
    const t = await treeOf(wideFiles());
    const out: Record<string, unknown> = {};
    const engineIds = defaultRegistry().all().filter((r) => r.stage === 'engine').map((r) => r.id);
    for (const engine of ['redocly', 'spectral'] as const) {
      const raw = await runCheck(t, { engine });
      const eng = raw.findings.filter((x) => x.rule.startsWith('OA-') || x.rule.startsWith('SC-') || x.rule.startsWith('EX-'));
      const cov = raw.coverage.filter((c) => c.state === 'failed');
      const E2 = engine === 'redocly' ? (await import('../../src/lint/engines/redocly.ts')).RedoclyEngine : (await import('../../src/lint/engines/spectral.ts')).SpectralEngine;
      const bundles: Record<string, string[]> = {};
      for (const allof of ['merge', 'keep'] as const) {
        const b = await bundleTree(t, { allof, skipCheck: true });
        const run = await new E2().run({ text: b.text, value: b.doc, uri: `bundle-${allof}.yaml` }, { codes: codesFor(engine, engineIds) });
        bundles[allof] = run.findings.map((x) => `${x.code} ${x.path.join('/')}`);
      }
      out[engine] = { rawTree: eng.map((x) => `${x.rule} ${x.location.file} ${x.location.pointer}`), failedCoverage: cov.map((c) => c.rule), bundles };
      expect(cov).toEqual([]);
    }
    measure(E, 'enginesOnBooleanSchemas', out);
    const falsePositives = Object.values(out).flatMap((o) => [...(o as { rawTree: string[] }).rawTree, ...Object.values((o as { bundles: Record<string, string[]> }).bundles).flat()]).filter((x) => /false|boolean/i.test(x));
    note(E, `TC-E40-13: Redocly and Spectral run without crashes on the entity tree and on both bundles; findings that mention boolean schemas: ${falsePositives.length ? falsePositives.join('; ') : 'none'}; no engine rule needed turning off for false property schemas.`);
    expect(falsePositives).toEqual([]);
  }, 300_000);

  it('TC-E40-14 findings on the bundle map back to the entity or view file and line through the source maps', async () => {
    const t = await treeOf(wideFiles());
    const b = await bundleTree(t, { allof: 'keep', skipCheck: true });
    const map = b.sourceMap('generator.yaml');
    const schemas = (b.doc!.components as { schemas: Record<string, unknown> }).schemas;
    const name = Object.keys(schemas).find((n) => n === 'CoreSymbolCreate') ?? Object.keys(schemas).find((n) => n.startsWith('CoreSymbolCreate'))!;
    const viewHit = lookupSourceMap(map, `/components/schemas/${name}/allOf/1/properties/priceDigits/maximum`);
    const entHit = lookupSourceMap(map, '/components/schemas/CoreSymbol/properties/priceDigits');
    expect(viewHit?.file).toBe(P.coreCreate);
    expect(entHit?.file).toBe(P.core);
    const mm = map.mappings[`/components/schemas/CoreSymbol`]?.[0] as { range?: { startLine: number } } | undefined;
    measure(E, 'sourceMap', { view: viewHit, entity: entHit, entityRange: mm?.range ?? null });
    note(E, `TC-E40-14: bundle pointers of view components (${name}) map to the view file and of the entity component to the entity file through the bundle source map (allof keep). With track N's view normalization in the generator output the mapping of merged view members depends on its origin bookkeeping (E-36).`);
  });

  it('TC-E40-15 ME and CC findings never embed API content in messages', () => {
    const texts = new Set([...Object.values(ME_TEMPLATES), ...Object.values(CC_TEMPLATES)]);
    const mine = all.filter((x) => x.rule.startsWith('ME-') || x.rule.startsWith('CC-'));
    expect(mine.length).toBeGreaterThan(10);
    for (const f of mine) expect(texts.has(f.message.text), `${f.rule} ${f.message.text}`).toBe(true);
    // API content (field names, refs) appears only in actual/expected
    for (const w of ['priceDigits', 'colour', 'CoreSymbol', 'secret']) expect(mine.some((f) => f.message.text.includes(w))).toBe(false);
  });

  it('TC-E40-16 aspec rules ME-004 prints documentation', async () => {
    const r = await runCli(['rules', 'ME-004']);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^# ME-004 view-loosens/);
    const list = await runCli(['rules']);
    for (const x of MODEL_RULES) expect(list.stdout).toContain(`${x.id}\t`);
  });
});

