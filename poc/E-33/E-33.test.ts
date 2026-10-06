import { describe, it, expect } from 'vitest';
import { isPlainObject } from '../../src/util/canon.ts';
import { buildModel } from '../../src/compare/model.ts';
import { runGate } from '../../src/compare/gates.ts';
import { decidedGate, migrationGate, type Decision } from '../../src/entity/infer/gate.ts';
import { cbridgeCopyTree, cbridgeInference, treeOfFiles } from '../E-32/cbridge.ts';
import { edit, readValue, type Files } from '../E-38/files.ts';
import { measure, note } from '../lib.ts';

const E = 'E-33';
const filesOf = async (opts = {}) => Object.fromEntries((await cbridgeInference(opts)).files) as Files;
const gateOn = async (files: Files) => migrationGate(await cbridgeCopyTree(), await treeOfFiles(files));

describe('E-33 migration equality gate', () => {
  it('TC-E33-01 cBridge copy tree vs entity tree, no decided fixes: zero differences', async () => {
    const t0 = performance.now();
    const g = await gateOn(await filesOf());
    const reordered = (await cbridgeInference()).report.counts.reorderedPayloads;
    measure(E, 'TC-01 gate', { ok: g.ok, differences: g.differences.length, ms: Math.round(performance.now() - t0), stages: g.stages, renamedComponents: { added: (g.planned[0] as { added: string[] }).added.length, removed: (g.planned[0] as { removed: string[] }).removed.length } });
    expect(g.differences).toEqual([]);
    expect(g.ok).toBe(true);
    note(E, `KILL-CRITERION (E-33: the effective model cannot represent normalized views exactly): not met. The cBridge entity tree (65 entities, 222 views, 164 operations) bundles to the same normalized effective model as the copy tree: zero differences in planned mode, the only planned change being the component inventory (placement-migration: copy-tree component names removed, entity and view names added). Property order is canonicalized on both sides: the entity fixes field order, which the v1.8 model treats as protected; ${reordered} payloads change order (EMD must state that migration reorders properties to the entity order, an annotation-only change).`);
  });

  it('TC-E33-01b endpoints that change between copy and entity tree without property-order canonicalization are order-only', async () => {
    const { normalizedTreeDoc } = await import('../../src/entity/semantics/bundle.ts');
    const { classifyChanges } = await import('../../src/compare/classify.ts');
    const o = { exclusions: 'drop', positions: 'drop', stripMarkers: true } as const;
    const copy = await cbridgeCopyTree();
    const ent = await treeOfFiles((await cbridgeInference()).files);
    const ch = classifyChanges(buildModel((await normalizedTreeDoc(copy, o)).doc), buildModel((await normalizedTreeDoc(ent, o)).doc));
    const endpoints = new Set(ch.map((c) => c.operation));
    const rules: Record<string, number> = {};
    for (const c of ch) rules[`${c.rule}/${c.class}`] = (rules[`${c.rule}/${c.class}`] ?? 0) + 1;
    measure(E, 'TC-01b changes without order canonicalization', { endpoints: endpoints.size, byRule: rules });
    expect(ch.every((c) => c.rule === 'properties-order' && c.class === 'annotation')).toBe(true);
    note(E, `TC-01b (answer to track W's "${endpoints.size} changed endpoints, none breaking" on the H4 migration MR): without property-order canonicalization the classifier reports ${endpoints.size} endpoints with ${ch.length} changes, every one \`properties-order\` (annotation): the entity fixes one field order and payloads that listed fields differently are reordered. They are neither decided fixes nor inference errors. A raw comparison of the allof-merged render bundles (resolvedEndpoints) shows a few more digest differences that come from allof-merge on the copy side (it concatenates \`examples\` arrays when a \`$ref\` sibling restates them, e.g. [6,5,6,5]), also not inference errors. Review of the migration MR should treat property order as annotation and collapse it.`);
  });

  it('TC-E33-02 with decisions applied: exactly the decided changes, each with its decision ID', async () => {
    const exact = await cbridgeInference();
    const decided = await cbridgeInference({ annotations: 'unify', applyReadOnly: true });
    const decisions: Decision[] = [];
    const seen = new Set<string>();
    for (const d of decided.report.annotationChanges) if (!seen.has(`a|${d.field}`)) { seen.add(`a|${d.field}`); decisions.push({ id: `D-ANN-${d.field}`, kind: 'annotations', field: d.field }); }
    for (const e of exact.report.entities) for (const f of e.readOnlyCandidates) if (!seen.has(`r|${f}`)) { seen.add(`r|${f}`); decisions.push({ id: `D-RO-${f}`, kind: 'readOnly', field: f }); }
    const g = await gateOn(Object.fromEntries(decided.files));
    expect(g.ok).toBe(false);
    const d = decidedGate(g.before, g.after, decisions);
    const byDecision: Record<string, number> = {};
    for (const c of d.changes) if (c.decision) byDecision[c.decision] = (byDecision[c.decision] ?? 0) + 1;
    const classes: Record<string, number> = {};
    for (const c of d.changes) classes[c.class] = (classes[c.class] ?? 0) + 1;
    measure(E, 'TC-02 decided changes', { decisions: decisions.length, changes: d.changes.length, byClass: classes, uncovered: d.uncovered.length, unused: d.unused, sample: d.changes.slice(0, 3).map((c) => ({ path: c.identityPath, rule: c.rule, decision: c.decision })) });
    expect(d.uncovered).toEqual([]);
    expect(d.unused).toEqual([]);
    expect(d.ok).toBe(true);
    // a decision that does not exist cannot cover a change: drop the readOnly decisions and the gate names the rest
    const noRo = decidedGate(g.before, g.after, decisions.filter((x) => x.kind !== 'readOnly'));
    expect(noRo.uncovered.length).toBeGreaterThan(0);
    expect(noRo.uncovered.every((c) => c.rule === 'readOnly')).toBe(true);
    note(E, `TC-02: with the E-52 stand-in decisions applied (annotations unified per field: ${decisions.filter((x) => x.kind === 'annotations').length} decisions; readOnly marked: ${decisions.filter((x) => x.kind === 'readOnly').length} decisions), the gate reports ${d.changes.length} classified changes (${JSON.stringify(classes)}), every one covered by a decision ID and every decision producing at least one change. The v1.8 PlannedChange union has no "decision" type: the decided gate is a second check on top of the classifier; the HLD gate table needs a \`decided-change\` planned change (decision ID, identity path, class) for migrations.`);
  });

  it('TC-E33-03 negative: inference drops a maxLength in one view; the gate fails and names the operation and pointer', async () => {
    const files = await filesOf();
    const view = Object.keys(files).sort().find((p) => p.includes('/views/') && JSON.stringify(readValue(files, p)).includes('"maxLength"') && (() => { const v = readValue(files, p) as { allOf: Record<string, any>[] }; return Object.values(v.allOf[1]?.properties ?? {}).some((x: any) => isPlainObject(x) && 'maxLength' in x); })())!;
    expect(view).toBeDefined();
    let field = '';
    const mutated = edit(files, view, (v) => { for (const [k, x] of Object.entries(v.allOf[1].properties as Record<string, any>)) if (isPlainObject(x) && 'maxLength' in x) { delete x.maxLength; field = k; break; } });
    const g = await gateOn(mutated);
    expect(g.ok).toBe(false);
    const d = g.differences.find((x) => x.kind === 'operation')!;
    expect(d.key).toMatch(/^(GET|PUT|POST|PATCH|DELETE) \//);
    expect(d.before?.pointer).toContain(`/properties/${field}`);
    measure(E, 'TC-03 negative maxLength', { view, field, differences: g.differences.length, first: d });
  });

  it('TC-E33-04 negative: a false exclusion removes a field the original payload had; the gate fails', async () => {
    const files = await filesOf();
    const mutated = edit(files, 'api/model/CoreSymbol/views/read.yaml', (v) => { v.allOf[1].properties.pricingTimeout = false; });
    const g = await gateOn(mutated);
    expect(g.ok).toBe(false);
    const keys = g.differences.map((x) => x.key);
    expect(keys).toContain('GET /api/v1/core/symbols/{}');
    expect(g.differences.find((x) => x.key === 'GET /api/v1/core/symbols/{}')!.before!.pointer).toContain('/properties/pricingTimeout');
    measure(E, 'TC-04 negative exclusion', { differences: keys });
  });

  it('TC-E33-05 negative: a readOnly field dropped from a request that accepted it; fails unless decided', async () => {
    const files = await filesOf();
    const mutated = edit(files, 'api/model/CoreSymbol/CoreSymbol.yaml', (v) => { v.properties.name.readOnly = true; });
    const g = await gateOn(mutated);
    expect(g.ok).toBe(false);
    expect(g.differences.map((x) => x.key)).toContain('POST /api/v1/core/symbols');
    const undecided = decidedGate(g.before, g.after, []);
    expect(undecided.ok).toBe(false);
    const req = undecided.uncovered.filter((c) => c.direction === 'request');
    expect(req.map((c) => c.rule)).toContain('property');
    expect(req.some((c) => c.class === 'non-breaking' || c.class === 'breaking')).toBe(true);
    const decided = decidedGate(g.before, g.after, [{ id: 'D-RO-name', kind: 'readOnly', field: 'name' }]);
    expect(decided.ok).toBe(true);
    measure(E, 'TC-05', { differences: g.differences.length, classified: undecided.changes.length, requestRemovals: req.length });
    note(E, 'TC-05: marking a field readOnly that requests carry removes it from every request body of the published contract (position filter); the gate fails with the request removals (the property, and its `required` entry, which OpenAPI applies to responses only for a readOnly field) and the response annotations, and passes only with a decision covering the field. Note that the v1.8 classifier calls the removal of an optional request property non-breaking, although a client that sends it now sends an undocumented field: readOnly marking must stay a decision, never an automatic fix.');
  });

  it('TC-E33-06 boolean false schemas in the effective model: exact, no false pass', () => {
    const doc = (schema: unknown) => ({ openapi: '3.1.0', info: { title: 't', version: '1' }, paths: { '/x': { post: { requestBody: { content: { 'application/json': { schema } } }, responses: { '200': { description: 'ok' } } } } } });
    const gate = (a: unknown, b: unknown) => runGate({ mode: 'preserve', before: doc(a), after: doc(b) }).ok;
    const obj = (props: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: 'object', properties: props, ...extra });
    const s = { type: 'string' };
    // equivalent spellings are equal
    expect(gate(obj({ a: s, x: false }), obj({ a: s, x: { not: {} } }))).toBe(true);
    expect(gate(obj({ a: s, x: true }), obj({ a: s, x: {} }))).toBe(true);
    expect(gate(obj({ a: s, x: false }, { additionalProperties: false }), obj({ a: s }, { additionalProperties: false }))).toBe(true);
    // different meanings are never equal
    expect(gate(obj({ a: s, x: false }), obj({ a: s }))).toBe(false); // open object: x forbidden vs allowed
    expect(gate(obj({ a: s, x: false }), obj({ a: s, x: {} }))).toBe(false);
    expect(gate(obj({ a: s, x: false }, { additionalProperties: false, required: ['x'] }), obj({ a: s }, { additionalProperties: false, required: ['x'] }))).toBe(false); // both unsatisfiable, kept distinct (conservative)
    expect(gate(obj({ a: s, x: false }, { patternProperties: { '^x': s }, additionalProperties: false }), obj({ a: s }, { patternProperties: { '^x': s }, additionalProperties: false }))).toBe(false);
    expect(gate(false, {})).toBe(false);
    expect(gate(false, { not: {} })).toBe(true);
    // the model keeps `false` as a distinct leaf
    const m = buildModel(doc(obj({ x: false })) as Record<string, unknown>);
    expect(JSON.stringify([...m.operations.values()][0]!.node)).toContain('"v":false');
    note(E, 'TC-06 (foundation change, src/compare/model.ts, additive): the effective model now canonicalizes boolean schemas: `true` equals `{}`, `{not: {}}` and `{not: true}` equal `false`, and a non-required `false` property of a closed object (additionalProperties: false, no patternProperties) equals its absence. Everything else stays distinct, so `x: false` in an open object never compares equal to a missing `x` (no false pass). E-10 and E-11 pass unchanged.');
  });
});
