import { describe, it, expect, beforeAll } from 'vitest';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { measure, note, REPO_ROOT } from '../lib.ts';
import { baseState, edit, editInPlace, F, rng } from '../E-56/fixture.ts';
import { FsStore } from '../../src/store/store.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { cloneState, stateFromTree, type TreeState } from '../../src/change/state.ts';
import { entityIndex } from '../../src/entity/model.ts';
import { operationsOf, renderBundleOf, treeOf } from '../../src/entity/version.ts';
import { reimport, type ReimportResult } from '../../src/reimport/reimport.ts';
import { clone, isPlainObject } from '../../src/util/canon.ts';
import { HTTP_METHODS } from '../../src/oas/tables.ts';

const X = 'E-44';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const CB = join(REPO_ROOT, 'test/fixtures/cbridge-entity/entity');

/** Operations of a bundled document: [path, method, operation]. */
function opsOfDoc(doc: Any): [string, string, Any][] {
  const out: [string, string, Any][] = [];
  for (const [p, item] of Object.entries(doc.paths ?? {}) as [string, Any][]) for (const m of HTTP_METHODS) if (item[m]) out.push([p, m, item[m]]);
  return out;
}
/** Component names whose schema is referenced by more than one operation (directly). */
function sharedComponents(doc: Any): Map<string, [string, string][]> {
  const uses = new Map<string, [string, string][]>();
  for (const [p, m, op] of opsOfDoc(doc)) {
    const refs = new Set<string>();
    const walk = (v: unknown) => { if (Array.isArray(v)) v.forEach(walk); else if (isPlainObject(v)) { if (typeof v.$ref === 'string' && v.$ref.startsWith('#/components/schemas/')) refs.add(v.$ref.slice(21)); else Object.values(v).forEach(walk); } };
    walk(op.requestBody); walk(op.responses);
    for (const r of refs) (uses.get(r) ?? uses.set(r, []).get(r)!).push([p, m]);
  }
  return uses;
}
function summarize(r: ReimportResult) {
  const byPlacement: Record<string, number> = {};
  for (const e of r.applied) byPlacement[e.placement] = (byPlacement[e.placement] ?? 0) + 1;
  return { differences: r.differences, appliedEdits: r.applied.length, automatic: r.applied.filter((e) => e.automatic).length, byPlacement, decisions: r.decisions.length, conflicts: r.conflicts.length, remainingEndpoints: r.remaining.length };
}

describe('E-44 upstream re-import', () => {
  it.todo('TC-E44-01 (manual) inventory of every API planned for aspec: "tree is the source of truth" or "generated upstream"');

  it('TC-E44-02 re-import a changed cBridge contract into the entity tree: edits per owner, conflicts against tree edits', async () => {
    if (!existsSync(join(CB, 'aspec.yaml'))) { note(X, 'TC-E44-02 skipped: the H4 cBridge entity fixture is missing'); return; }
    const tree = stateFromTree(await loadTree(new FsStore(CB)));
    const idx = entityIndex(await treeOf(tree));
    const U0 = clone(await renderBundleOf(tree)) as Any;
    const U1 = clone(U0) as Any;
    const S = U1.components.schemas as Record<string, Any>;
    const namesOf = (e: string) => [e, ...idx.entities.get(e)!.views.keys()].filter((n) => S[n]);
    const changes: string[] = [];
    // 1. entity-wide documentation change: CoreSymbol.name described in every payload that shows it
    for (const n of namesOf('CoreSymbol')) if (isPlainObject(S[n].properties?.name)) S[n].properties.name.description = 'Symbol name, unique per tenant (upstream)';
    changes.push('entity-wide description');
    // 2. new optional field in every payload of Lp
    for (const n of namesOf('Lp')) if (isPlainObject(S[n].properties) && S[n].unevaluatedProperties !== false) S[n].properties.upstreamRegion = { type: 'string', maxLength: 32 };
    changes.push('new field in every Lp payload');
    // 3. one payload (view) tightened: the first string field with maxLength of CoreSymbolRead
    const readField = Object.entries(S.CoreSymbolRead?.properties ?? {}).find(([, v]: Any) => typeof v?.maxLength === 'number')?.[0];
    if (readField) { S.CoreSymbolRead.properties[readField].maxLength -= 1; changes.push(`CoreSymbolRead.${readField} tightened`); }
    // 4. a shared enum gains a value
    const en = Object.keys(S).find((n) => Array.isArray(S[n].enum) && n.endsWith('Enum'))!;
    S[en].enum.push('UPSTREAM_NEW');
    changes.push(`enum ${en} + value`);
    // 5. operation-level changes
    const ops = opsOfDoc(U1);
    const [p1, m1, o1] = ops[0]!;
    (o1.parameters ??= []).push({ name: 'traceId', in: 'header', schema: { type: 'string' } });
    const [, , o2] = ops[1]!;
    const st = Object.keys(o2.responses)[0]!;
    o2.responses[st].description = `${o2.responses[st].description ?? ''} (upstream)`;
    changes.push('header parameter added', 'response description');
    // 6. endpoint added and removed
    U1.paths['/api/v1/upstream/health'] = { get: { operationId: 'getUpstreamHealth', responses: { '200': { description: 'ok' } } } };
    const [p3, m3] = ops[ops.length - 1]!;
    delete U1.paths[p3][m3];
    if (!Object.keys(U1.paths[p3]).some((k) => (HTTP_METHODS as readonly string[]).includes(k))) delete U1.paths[p3];
    changes.push('endpoint added', 'endpoint removed');
    // 7. a tree edit since the import that upstream changes differently: conflict
    const sch = idx.entities.get('Schedule')!;
    const sf = Object.keys(sch.fields).find((f) => isPlainObject(sch.fields[f]) && (sch.fields[f] as Any).type === 'string')!;
    const treeEdited = edit(tree, sch.file.slice(tree.root.length + 1), (v) => { v.properties[sf].description = 'Tree wording'; });
    for (const n of namesOf('Schedule')) if (isPlainObject(S[n].properties?.[sf])) S[n].properties[sf].description = 'Upstream wording';
    changes.push(`Schedule.${sf} description (also edited in the tree)`);
    const t0 = performance.now();
    const r = await reimport(treeEdited, U0, U1);
    const ms = Math.round(performance.now() - t0);
    const sum = summarize(r);
    measure(X, 'TC-E44-02 cBridge re-import', { ...sum, ms, upstreamChanges: changes });
    expect(r.conflicts.length).toBeGreaterThan(0);
    expect(r.conflicts.every((c) => c.pointer.endsWith(`/${sf}/description`) && c.tree === 'Tree wording' && c.upstream === 'Upstream wording'), JSON.stringify(r.conflicts.slice(0, 3))).toBe(true);
    expect(r.applied.find((e) => e.placement === 'endpoint-added')).toBeDefined();
    expect(r.applied.find((e) => e.placement === 'endpoint-removed')).toBeDefined();
    // the inferred cBridge views restate entity fields, so an entity-wide change lands in every view that restates it
    const nameEdits = r.applied.filter((e) => e.file?.startsWith('model/CoreSymbol/') && e.path?.endsWith('name/description'));
    expect(nameEdits.length).toBeGreaterThan(0);
    measure(X, 'TC-E44-02 files for one entity-wide change (CoreSymbol.name description)', nameEdits.map((e) => e.file));
    expect(r.applied.some((e) => e.placement === 'shared')).toBe(true);
    expect(r.applied.some((e) => e.placement === 'operation' && e.path?.startsWith('parameters['))).toBe(true);
    // every endpoint that still differs from the new contract is explained by a decision or a conflict
    const explained = new Set([...r.decisions.flatMap((d) => d.endpoints), ...r.conflicts.map((c) => c.endpoint)]);
    const unexplained = r.remaining.filter((k) => !explained.has(k));
    measure(X, 'TC-E44-02 unexplained remaining endpoints', unexplained);
    expect(unexplained).toEqual([]);
    expect((await treeOf(r.state)).findings.filter((f) => f.level === 'E')).toEqual([]);
    note(X, `TC-E44-02 finding: the inferred cBridge entity tree (H4) restates entity fields in the view overrides, so an entity-wide upstream change (CoreSymbol.name description) lands in ${nameEdits.length} view file(s) instead of the entity file, and a tree edit to the entity field is hidden by those restatements. Inference (E-32) should state only what differs from the entity in a view; otherwise the entity is not the single place of a field's definition.`);
    note(X, `TC-E44-02 (cBridge entity tree, ${Object.keys(U0.paths).length} paths): ${changes.length} upstream changes gave ${r.differences} endpoint-level differences, ${sum.automatic} automatic edits (${JSON.stringify(sum.byPlacement)}), ${r.decisions.length} decisions for a person, ${r.conflicts.length} conflicts with tree edits; ${r.remaining.length} endpoints differ from the new contract afterwards (${unexplained.length} not explained by a decision or conflict). Upstream base = the tree's own render bundle (the contract as last imported); a real upstream needs the E-33 normalization to compare.`);
    void p1; void m1;
  }, 600_000);

  it('TC-E44-03 upstream operationId rename and path change', async () => {
    const B = await baseState();
    const U0 = clone(await renderBundleOf(B)) as Any;
    const U1 = clone(U0) as Any;
    U1.paths['/api/v1/lps'].get.operationId = 'listLiquidityProviders';
    U1.paths['/api/v1/providers'] = { post: U1.paths['/api/v1/lps'].post };
    delete U1.paths['/api/v1/lps'].post;
    const r = await reimport(B, U0, U1);
    expect(r.applied.map((e) => [e.placement, e.file])).toEqual(expect.arrayContaining([
      ['rename', 'paths/v1/lps/listLiquidityProviders.yaml'],
      ['move', 'paths/v1/providers/postApiV1Lps.yaml'],
    ]));
    expect(r.state.files.has('paths/v1/lps/getApiV1Lps.yaml')).toBe(false);
    expect(operationsOf(r.state).get('POST /api/v1/providers')!.file).toBe('paths/v1/providers/postApiV1Lps.yaml');
    expect(r.remaining).toEqual([]);
    expect((await treeOf(r.state)).findings).toEqual([]);
  });

  it('TC-E44-04 an upstream change to one payload that the tree models as a shared view: override or entity change?', async () => {
    const B = await baseState();
    const U0 = clone(await renderBundleOf(B)) as Any;
    // PUT response only: quoteAsset maxLength 3 (CoreSymbolRead is shared by GET, POST and PUT)
    const U1 = clone(U0) as Any;
    const copy = clone(U1.components.schemas.CoreSymbolRead) as Any;
    copy.properties.quoteAsset.maxLength = 3;
    U1.paths['/api/v1/core/symbols/{symbol_id}'].put.responses['200'].content['application/json'].schema = copy;
    const skip = await reimport(B, U0, U1);
    expect(skip.decisions).toHaveLength(1);
    expect(skip.decisions[0]!.question).toContain('override in those endpoints, change the view, or change the entity');
    expect(skip.remaining).toEqual(['PUT /api/v1/core/symbols/{symbol_id}']);
    const over = await reimport(B, U0, U1, { decide: () => 'override' });
    expect(over.remaining).toEqual([]);
    const put = over.state.files.get(F.put)!.value as Any;
    expect(put.responses['200'].content['application/json'].schema.allOf[1]).toEqual({ properties: { quoteAsset: { maxLength: 3 } } });
    // how often a person decides: a mix of upstream changes, half to a component (all its users), half to one endpoint's payload
    const uses = sharedComponents(U0);
    const r = rng(44);
    let decisions = 0, auto = 0, total = 0;
    const comps = [...uses].filter(([n]) => n.startsWith('CoreSymbol') || n.startsWith('Lp') || n.startsWith('Schedule'));
    for (let i = 0; i < 20; i++) {
      const V1 = clone(U0) as Any;
      const [name, users] = comps[Math.floor(r() * comps.length)]!;
      const field = Object.entries(V1.components.schemas[name].properties ?? {}).find(([, v]: Any) => isPlainObject(v) && v.type === 'string')?.[0];
      if (!field) continue;
      const oneEndpoint = r() < 0.5 && users.length > 1;
      if (oneEndpoint) {
        const [p, m] = users[0]!;
        const c = clone(V1.components.schemas[name]) as Any;
        c.properties[field].description = `upstream ${i}`;
        const op = V1.paths[p][m];
        const walk = (v: Any): Any => Array.isArray(v) ? v.map(walk) : isPlainObject(v) ? (v.$ref === `#/components/schemas/${name}` ? c : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))) : v;
        op.responses = walk(op.responses);
        if (op.requestBody) op.requestBody = walk(op.requestBody);
      } else V1.components.schemas[name].properties[field].description = `upstream ${i}`;
      const x = await reimport(B, U0, V1);
      total++;
      if (x.decisions.length) decisions++; else auto++;
    }
    measure(X, 'TC-E44-04 decision rate', { upstreamChanges: total, needsPerson: decisions, automatic: auto });
    note(X, `TC-E44-04: of ${total} single upstream changes (about half to a whole component, half to one endpoint's payload of a component the tree shares as a view), ${decisions} needed a person (override, view or entity change) and ${auto} were placed automatically. A change to one endpoint's copy of a shared payload is always a decision; a change to a whole upstream component is automatic when the tree's views match the upstream components.`);
    note(X, `KILL-CRITERION (E-44): conditional. Re-import needs a person for ${decisions} of ${total} changes in the mix; it is "most changes" exactly when the upstream generator changes payloads per endpoint (copy style, as cBridge is written) instead of per shared component. TC-E44-01 (the inventory) decides whether any upstream-generated API exists; if one does and its payloads are per-endpoint copies, keep it on the copy-based design.`);
  }, 600_000);
});

void cloneState; void editInPlace;
