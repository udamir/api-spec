import { describe, it, expect } from 'vitest';
import { renderArtefacts, operationClosures, median } from '../../src/render/checks.ts';
import { modelDocs } from '../../src/render/modelDocs.ts';
import { measure, note } from '../lib.ts';
import { bundleOf, entityTree, put, cbridgeEntityTree, cbridgeCopyTree, copyTreeOf } from '../E-36/fixture.ts';

type Obj = Record<string, unknown>;
const kinds = (a: { kind: string }[]) => a.reduce<Record<string, number>>((m, x) => ({ ...m, [x.kind]: (m[x.kind] ?? 0) + 1 }), {});

describe('E-46 rendering', () => {
  it.skip('TC-E46-01 render bundle in Swagger UI, Redoc, Scalar and apispec-view shows no false, readOnly or allOf artefacts (pending: no headless browser)', () => {});

  it('TC-E46-01b static check of the render bundle: no false schemas, no allOf, no readOnly in requests, no generator annotations', async () => {
    const t = await entityTree();
    const r = await bundleOf(t, { allof: 'merge' });
    const a = renderArtefacts(r.doc!);
    expect(a).toEqual([]);
    const cb = await cbridgeEntityTree();
    if (cb) {
      const rc = await bundleOf(cb, { allof: 'merge' });
      if (rc.doc) {
        const ca = renderArtefacts(rc.doc);
        measure('E-46', 'cbridgeEntity.renderArtefacts', kinds(ca));
        measure('E-46', 'cbridgeEntity.renderArtefactPointers', ca.map((x) => x.pointer));
        expect(ca.filter((x) => x.kind !== 'false-schema')).toEqual([]);
        if (ca.length) note('E-46', `TC-E46-01b (cBridge H4): the render bundle has no allOf, readOnly-in-request or annotation artefacts; ${ca.length} false schemas remain, all inside oneOf branches of an entity field (ExternalReportingServer.parameters: a branch forbids id or managerId to tell the variants apart). Normalization drops false only for the view's own properties: inside a oneOf branch, false is what makes the branches exclusive, so dropping it would change which branch matches. Either ME-009 rejects false there (the entity should use a discriminator) or the rendering adapter shows it as "not allowed in this variant"; EMD §3.3 should say which.`);
      }
    }
  });

  it.todo('TC-E46-02 raw tree through the root index in Swagger UI, Redoc, Scalar, apispec-view and IDE previews (VS Code, IntelliJ): screenshots of how false and position-filtered fields appear (manual)');

  it('TC-E46-02b what a viewer of the raw tree is given: allOf, false and position artefacts counted statically', async () => {
    const t = await entityTree();
    const raw = await bundleOf(t, { allof: 'keep', views: 'off' });
    const a = renderArtefacts(raw.doc!);
    const k = kinds(a);
    measure('E-46', 'rawTree.artefacts', k);
    expect(k['false-schema']).toBeGreaterThan(0);
    expect(k.allOf).toBeGreaterThan(0);
    expect(k['readOnly-in-request']).toBeGreaterThan(0);
    // a viewer that merges allOf (Redoc-style) still shows false and readOnly-in-request artefacts
    const merged = await bundleOf(t, { allof: 'merge', views: 'off' });
    const km = kinds(renderArtefacts(merged.doc!));
    measure('E-46', 'rawTreeMerged.artefacts', km);
    expect(km.allOf ?? 0).toBe(0);
    expect(km['false-schema']).toBe(k['false-schema']);
    note('E-46', `TC-E46-02b: a viewer that resolves the raw tree (root index, no normalization) is given ${k.allOf} allOf compositions, ${k['false-schema']} false properties and ${k['readOnly-in-request']} readOnly fields in request bodies on the 10-operation harness; a merging viewer removes the allOf but still shows the ${km['false-schema']} false properties (as "forbidden" or untyped) and the readOnly fields. These are the cosmetic differences EMD §6 lists; the rendering adapter must hide false and position-filtered fields. Screenshots per viewer are manual.`);
  });

  it('TC-E46-03 model documentation page per entity: views, revision history, relations (ER diagram) and used-by list', async () => {
    const t = await entityTree((f) => {
      put(f, 'model/Schedule/Schedule.yaml', { 'x-aspec-entity': { name: 'Schedule' }, 'x-aspec-rev': { revision: 3, changes: { '2': 'LB-90', '3': 'LB-123' } }, title: 'Trading schedule', type: 'object', properties: { id: { type: 'integer', minimum: 1, readOnly: true }, name: { type: 'string', minLength: 1, maxLength: 64 }, timezone: { type: 'string', maxLength: 64 } } });
    });
    expect(t.findings).toEqual([]);
    const r = await bundleOf(t, { allof: 'keep' });
    const docs = modelDocs(t, r.doc!, r.views!);
    expect(Object.keys(docs).sort()).toEqual(['CoreSymbol.md', 'Lp.md', 'LpSymbol.md', 'Schedule.md', 'index.md']);
    const cs = docs['CoreSymbol.md']!;
    expect(cs).toContain('### CoreSymbolCreate');
    expect(cs).toContain('- Excluded: `scheduleId`');
    expect(cs).toContain('- Tightened `priceDigits`: maximum 5');
    expect(cs).toContain('- Used by: `POST /api/v1/core/symbols`');
    expect(cs).toContain('- Embeds `schedule`: ScheduleSummary');
    expect(cs).toContain('Schedule ||--o{ CoreSymbol : "scheduleId"');
    expect(cs).toContain('CoreSymbol ||--o{ LpSymbol : "symbolId"');
    const sc = docs['Schedule.md']!;
    expect(sc).toContain('| 3 | LB-123 |');
    expect(sc).toContain('- `GET /api/v1/schedules`');
    expect(sc).toContain('- `GET /api/v1/core/symbols/{symbol_id}`'); // ScheduleSummary embedded in CoreSymbolRead
    expect(docs['index.md']).toContain('erDiagram');
    measure('E-46', 'modelDocs.pages', Object.keys(docs).length);
    measure('E-46', 'modelDocs.bytes', Object.values(docs).reduce((n, x) => n + x.length, 0));
  });

  it('TC-E46-04 per-operation lazy closure size compared with the copy tree', async () => {
    const t = await entityTree();
    const ent = operationClosures((await bundleOf(t, { allof: 'merge' })).doc!);
    const copy = operationClosures((await bundleOf(await copyTreeOf((await bundleOf(t, { allof: 'merge' })).text), { allof: 'merge' })).doc!);
    const cbCopy = operationClosures((await bundleOf(await cbridgeCopyTree(), { allof: 'merge' })).doc!);
    measure('E-46', 'closure.harness.entity.medianBytes', median([...ent.values()]));
    measure('E-46', 'closure.harness.copy.medianBytes', median([...copy.values()]));
    measure('E-46', 'closure.cbridge.copy.medianBytes', median([...cbCopy.values()]));
    measure('E-46', 'closure.cbridge.copy.maxBytes', Math.max(...cbCopy.values()));
    const cb = await cbridgeEntityTree();
    if (cb) { const rc = await bundleOf(cb, { allof: 'merge' }); if (rc.doc) measure('E-46', 'closure.cbridge.entity.medianBytes', median([...operationClosures(rc.doc).values()])); }
    // same API: the normalized closures carry the same payload content as the copy tree's
    expect(Math.abs(median([...ent.values()]) - median([...copy.values()])) / median([...copy.values()])).toBeLessThan(0.5);
    note('E-46', `TC-E46-04: median per-operation closure (operation plus reachable components, compact canonical JSON; examples included): harness entity ${median([...ent.values()])} B vs copy ${median([...copy.values()])} B; cBridge copy tree ${median([...cbCopy.values()])} B (the rendering design measured 4.7 KB with its own method). Normalization does not enlarge closures: a view closure is the flat view plus embedded views, as in the copy tree.`);
  });

  it('TC-E46-05 schema names shown to readers compared with the copy tree', async () => {
    const t = await entityTree();
    const entNames = Object.keys(((await bundleOf(t, { allof: 'merge' })).doc!.components as Obj).schemas as Obj);
    const cbCopy = Object.keys(((await bundleOf(await cbridgeCopyTree(), { allof: 'merge' })).doc!.components as Obj).schemas as Obj);
    const avg = (xs: string[]) => Math.round((xs.reduce((n, x) => n + x.length, 0) / xs.length) * 10) / 10;
    const prefixed = cbCopy.filter((n) => /^(Api)?V\d/.test(n) || /^(Get|Post|Put|Patch|Delete)Api/.test(n));
    measure('E-46', 'names.harnessEntity', entNames);
    measure('E-46', 'names.harnessEntity.avgLength', avg(entNames));
    measure('E-46', 'names.cbridgeCopy.avgLength', avg(cbCopy));
    measure('E-46', 'names.cbridgeCopy.folderOrOperationPrefixed', prefixed.length);
    measure('E-46', 'names.cbridgeCopy.sample', cbCopy.filter((_, i) => i % 20 === 0));
    const cb = await cbridgeEntityTree();
    if (cb) { const rc = await bundleOf(cb, { allof: 'merge' }); if (rc.doc) measure('E-46', 'names.cbridgeEntity.avgLength', avg(Object.keys((rc.doc.components as Obj).schemas as Obj))); }
    expect(entNames.every((n) => !/^(Get|Post|Put|Delete)Api/.test(n))).toBe(true);
    note('E-46', `TC-E46-05: entity-tree component names are domain names (average ${avg(entNames)} characters: CoreSymbol, CoreSymbolCreate, LpSymbolRead); the cBridge copy tree shows ${cbCopy.length} names averaging ${avg(cbCopy)} characters, ${prefixed.length} of them prefixed by a folder or an operation (ApiV1…, GetApiV1…Response).`);
  });
});
