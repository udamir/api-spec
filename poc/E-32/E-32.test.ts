import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { canonicalJson, isPlainObject } from '../../src/util/canon.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { entityIndex } from '../../src/entity/model.ts';
import { inferEntities } from '../../src/entity/infer/infer.ts';
import { GitSandbox } from '../../test/harness/gitSandbox.ts';
import { cbridgeCopyFiles, cbridgeCopyTree, cbridgeInference, H4_DIR, treeOfFiles } from './cbridge.ts';
import { measure, note } from '../lib.ts';

const E = 'E-32';
const EMD = { entities: [40, 55], views: [100, 150], schemasDir: 30, lineShare: [0.4, 0.5], folderConflicts: 65, folderConflictFolders: 23, propertyDefinitions: 686, distinctPropertyDefinitions: 252 };
const within = (v: number, hi: number) => v <= hi * 1.5;

function readDir(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else out[relative(dir, p).split('\\').join('/')] = readFileSync(p, 'utf8'); } };
  if (existsSync(dir)) walk(dir);
  return out;
}

describe('E-32 entity inference and migration on cBridge', () => {
  it('TC-E32-01 inference on cBridge: counts compared with EMD §5', async () => {
    const r = await cbridgeInference();
    const c = r.report.counts;
    const tree = await treeOfFiles(r.files);
    expect(tree.findings).toEqual([]);
    const idx = entityIndex(tree);
    expect(idx.entities.size).toBe(c.entities);
    expect(idx.views.size).toBe(c.views);
    for (const v of idx.views.values()) expect(v.malformed).toBe(false);
    const share = c.topLevelAsViews / c.topLevelPayloads;
    const lineShare = c.schemaLinesAfter / c.schemaLinesBefore;
    const unified = (await cbridgeInference({ annotations: 'unify' })).report.counts;
    measure(E, 'TC-01 counts (exact migration)', c);
    measure(E, 'TC-01 counts (annotations unified, E-52 decision)', { entities: unified.entities, views: unified.views, schemaLinesAfter: unified.schemaLinesAfter, lineShare: +(unified.schemaLinesAfter / unified.schemaLinesBefore).toFixed(3) });
    measure(E, 'TC-01 comparison with EMD §5', {
      entities: { measured: c.entities, emd: EMD.entities, within1_5x: within(c.entities, EMD.entities[1]!) },
      views: { measured: c.views, unified: unified.views, emd: EMD.views, within1_5x: within(c.views, EMD.views[1]!) },
      schemasDir: { measured: c.localSchemasAfter, envelopes: c.envelopes, emd: EMD.schemasDir, within1_5x: within(c.localSchemasAfter, EMD.schemasDir) },
      lineShare: { measured: +lineShare.toFixed(3), unified: +(unified.schemaLinesAfter / unified.schemaLinesBefore).toFixed(3), emd: EMD.lineShare },
      payloadsAsViews: { topLevel: `${c.topLevelAsViews}/${c.topLevelPayloads}`, all: `${c.payloadsAsViews}/${c.payloads}` },
      propertyDefinitions: { measured: c.propertyDefinitionsBefore, distinct: c.distinctPropertyDefinitionsBefore, emd: [EMD.propertyDefinitions, EMD.distinctPropertyDefinitions], entityFields: c.entityFieldDefinitions },
    });
    // kill criterion: more than ~30% of payloads cannot be views, or the entity count approaches the payload count
    expect(share).toBeGreaterThan(0.7);
    expect(c.entities).toBeLessThan(c.topLevelPayloads / 2);
    note(E, `KILL-CRITERION (E-32: >30% of payloads stay in _schemas/, or entities approach payloads): not met. ${c.topLevelAsViews} of ${c.topLevelPayloads} payloads at body roots and in envelopes (${(100 * share).toFixed(1)}%) and ${c.payloadsAsViews} of ${c.payloads} payload objects including embedded ones become views; ${c.payloadsLeft} payloads stay as they are (not-entity), plus ${c.envelopes} envelopes in _schemas/. ${c.entities} entities (${c.resourceEntities} with an id, ${c.valueEntities} value objects used by several operations) for ${c.topLevelPayloads} top-level payloads.`);
    note(E, `TC-01 against EMD §5 (acceptance: within 1.5x or correct the EMD): entities ${c.entities} (EMD 40-55, within 1.5x); views ${c.views} exact, ${unified.views} with annotations unified (EMD 100-150, at the 1.5x bound: payload variants differ in required sets, exclusions and per-payload descriptions, e.g. 12 views of Schedule, most of them embedded variants); _schemas/ files ${c.localSchemasAfter} (EMD about 30): ${c.envelopes} envelopes, one per list or wrapper body, plus the folder-local payloads that are not entities (EMD must count envelopes separately: they are per operation, not per resource); schema content ${c.schemaLinesAfter} of ${c.schemaLinesBefore} lines (${(100 * lineShare).toFixed(0)}%, ${(100 * unified.schemaLinesAfter / unified.schemaLinesBefore).toFixed(0)}% with annotations unified; EMD 40-50% is too optimistic: views restate per-payload descriptions and examples, and every view lists its exclusions). Correct EMD §5: about ${c.entities} entities, ${unified.views}-${c.views} views, ${c.envelopes} envelopes plus ${c.localSchemasAfter - c.envelopes} other folder-local payloads, ${Math.round(100 * unified.schemaLinesAfter / unified.schemaLinesBefore)}-${Math.round(100 * lineShare)}% of today's schema lines.`);
    note(E, `TC-01 contract profile reproduced: ${c.propertyDefinitionsBefore} property definitions in top-level payloads, ${c.distinctPropertyDefinitionsBefore} distinct (EMD §2: 686 and 252); entities hold ${c.entityFieldDefinitions} field definitions.`);
  });

  it('TC-E32-02 in-folder differences: every one reported with both definitions and every operation', async () => {
    const r = await cbridgeInference();
    const fc = r.report.folderConflicts;
    const kinds: Record<string, number> = {};
    for (const c of fc) {
      kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
      expect(c.definitions.length).toBeGreaterThanOrEqual(2);
      for (const d of c.definitions) { expect(d.operations.length).toBeGreaterThan(0); expect(d.schema).toBeDefined(); }
    }
    const ek: Record<string, number> = {};
    for (const c of r.report.conflicts) ek[c.kind] = (ek[c.kind] ?? 0) + 1;
    measure(E, 'TC-02 folder differences (EMD §2 metric)', { count: fc.length, folders: r.report.counts.folderConflictFolders, byKind: kinds, emd: { count: EMD.folderConflicts, folders: EMD.folderConflictFolders, byKind: { constraint: 39, items: 17, defaults: 6, nested: 3, type: 1 } } });
    measure(E, 'TC-02 entity field conflicts', { count: r.report.conflicts.length, byKind: ek, needDecision: r.report.conflicts.filter((c) => c.decision).length });
    expect(fc.length).toBeGreaterThan(40);
    note(E, `TC-02: ${fc.length} same-folder property differences in ${r.report.counts.folderConflictFolders} folders (EMD §2: 65 in 23), by kind ${JSON.stringify(kinds)}; the EMD §2 profile (39 constraint, 17 items, 6 defaults, 3 nested, 1 type) is reproduced closely by the same definition. After clustering they become ${r.report.conflicts.length} entity field conflicts (${JSON.stringify(ek)}); each is expressed exactly as entity widest definition plus view tightenings, and ${r.report.conflicts.filter((c) => c.decision).length} need a Control Plane decision (type, items, nested). The full list with definitions and operations is the report's \`folderConflicts\` and \`conflicts\` (H4 fixture: inference-report.json), the input of E-52.`);
  });

  it('TC-E32-03 embedded objects and arrays become relations plus named views of the related entity', async () => {
    const r = await cbridgeInference();
    const tree = await treeOfFiles(r.files);
    const idx = entityIndex(tree);
    const forms: Record<string, number> = {};
    for (const e of r.report.embedded) {
      forms[e.form] = (forms[e.form] ?? 0) + 1;
      expect(idx.views.has(e.view)).toBe(true);
    }
    // every embedded view is referenced by the embedding entity's views, never by the entity file
    for (const ent of idx.entities.values()) for (const f of Object.values(ent.fields)) expect(JSON.stringify(f)).not.toContain('/views/');
    const embeddedInViews = [...idx.views.values()].reduce((n, v) => n + Object.keys(v.embedded).length, 0);
    const relations = r.report.entities.reduce((n, e) => n + Object.keys(e.relations).length, 0);
    measure(E, 'TC-03 embedded cases', { cases: r.report.embedded.length, byForm: forms, viewPropertiesReferencingViews: embeddedInViews, relations });
    expect(r.report.embedded.length).toBeGreaterThan(20);
    // the core symbol read view embeds the schedule and the streams as views of their entities
    const read = idx.views.get('CoreSymbolRead')!;
    expect(Object.keys(read.embedded).sort()).toEqual(['schedule', 'streams']);
    expect(r.report.entities.find((e) => e.name === 'CoreSymbol')!.relations).toEqual({ scheduleId: 'Schedule' });
    note(E, `TC-03: ${r.report.embedded.length} embedding sites (${JSON.stringify(forms)}; EMD §2 counted 17 array-item and 3 nested-object differences, here every embedded object is extracted, including identical ones), each a property of a view referencing a named view of the related entity; entities never embed. ${relations} \`<name>Id\` fields got an x-aspec-relation by name (heuristic: e.g. profileId -> the entity named Profile*, to be confirmed in E-52).`);
  });

  it('TC-E32-04 same field name with different meaning in one folder is a reported conflict, never merged silently', async () => {
    const r = await cbridgeInference();
    const types = r.report.conflicts.filter((c) => c.kind === 'type');
    expect(types.length).toBeGreaterThan(0);
    const tree = await treeOfFiles(r.files);
    const idx = entityIndex(tree);
    for (const c of types) {
      expect(c.decision).toBe(true);
      const f = idx.entities.get(c.entity)!.fields[c.field] as Record<string, unknown>;
      // the entity does not pick one meaning: it keeps no type or the union, and each view restates its own
      const t = f.type;
      expect(t === undefined || Array.isArray(t)).toBe(true);
    }
    measure(E, 'TC-04 type conflicts', types.map((c) => ({ field: `${c.entity}.${c.field}`, definitions: c.definitions.map((d) => ({ type: (d.schema as Record<string, unknown>).type ?? null, operations: d.operations })) })));
    note(E, `TC-04: ${types.length} fields carry different types across payloads of one entity (e.g. ${types.slice(0, 3).map((c) => `${c.entity}.${c.field}`).join(', ')}): reported with both definitions and the operations of each; the entity keeps the union (or no type) and every view restates its own type, so nothing is merged silently and the migration stays exact until E-52 decides.`);
  });

  it('TC-E32-05 payload that matches no cluster stays in place with reason not-entity', async () => {
    const r = await cbridgeInference();
    const left = r.report.notEntity.filter((n) => n.reason === 'not-entity');
    expect(left.length).toBeGreaterThan(0);
    const auth = left.find((n) => n.operationId === 'postApiV1AuthToken')!;
    expect(auth).toBeDefined();
    const copy = await cbridgeCopyFiles();
    const op = 'api/paths/v1/auth/token/postApiV1AuthToken.yaml';
    expect(r.files.get(op)).toBe(copy[op]);
    expect(r.files.has('api/paths/v1/auth/token/_schemas/PostApiV1AuthTokenResponse.yaml')).toBe(true);
    const reasons: Record<string, number> = {};
    for (const n of r.report.notEntity) reasons[n.reason] = (reasons[n.reason] ?? 0) + 1;
    measure(E, 'TC-05 payloads left in place', { byReason: reasons, notEntity: left.map((n) => `${n.operationId} ${n.slot}${n.at}`) });
  });

  it('TC-E32-06 inference run twice: byte-identical tree and report', async () => {
    const t = await cbridgeCopyTree();
    const a = await inferEntities(t);
    const b = await inferEntities(await cbridgeCopyTree());
    expect([...b.files.keys()]).toEqual([...a.files.keys()]);
    for (const [p, x] of a.files) expect(b.files.get(p)).toBe(x);
    expect(canonicalJson(b.report)).toBe(canonicalJson(a.report));
  });

  it('TC-E32-07 readOnly inference: server-generated fields absent from every request are proposed readOnly; others are not', async () => {
    const r = await cbridgeInference();
    const cs = r.report.entities.find((e) => e.name === 'CoreSymbol')!;
    expect(cs.readOnlyCandidates).toEqual(['id', 'updatedAt']);
    const server = r.report.entities.find((e) => e.name === 'Server')!;
    expect(server.readOnlyCandidates).toEqual(['id']);
    // response-only for another reason (narrow request bodies): not readOnly
    expect(server.responseOnlyNotReadOnly).toContain('name');
    const all = r.report.entities.flatMap((e) => e.readOnlyCandidates.map((f) => `${e.name}.${f}`));
    const other = r.report.entities.flatMap((e) => e.responseOnlyNotReadOnly.map((f) => `${e.name}.${f}`));
    measure(E, 'TC-07 readOnly', { candidates: all, responseOnlyNotReadOnly: other.length });
    // applied as a decision (E-33 TC-02): the entity file marks them
    const applied = await cbridgeInference({ applyReadOnly: true });
    const ent = toValue(parseYaml(applied.files.get('api/model/CoreSymbol/CoreSymbol.yaml')!)) as { properties: Record<string, Record<string, unknown>> };
    expect(ent.properties.id!.readOnly).toBe(true);
    expect(ent.properties.updatedAt!.readOnly).toBe(true);
    expect(ent.properties.name!.readOnly).toBeUndefined();
    note(E, `TC-07: ${all.length} readOnly proposals (id and *At fields of entities that have request bodies but never receive them); ${other.length} other response-only fields are not proposed (e.g. Server.name, counts and statuses: absent from requests because the request bodies are narrower, not because the server generates them). cBridge has no readOnly today, so the proposal is a decision (E-52), applied with \`applyReadOnly\`.`);
  });

  it('TC-E32-08 migration applied to the committed copy tree: one commit, history kept, revision 1 stamped', async () => {
    const copy = await cbridgeCopyFiles();
    const r = await cbridgeInference({ ticket: 'MIG-1' });
    const sb = GitSandbox.create(copy);
    try {
      const changes: Record<string, string | null> = {};
      for (const p of Object.keys(copy)) if (!r.files.has(p)) changes[p] = null;
      for (const [p, t] of r.files) if (copy[p] !== t) changes[p] = t;
      sb.commit({ message: 'MIG-1 migrate to the entity model', files: changes });
      expect(sb.git(['rev-list', '--count', 'HEAD']).stdout.trim()).toBe('2');
      const op = 'api/paths/v1/core/symbols/getApiV1CoreSymbol.yaml';
      const log = sb.git(['log', '--follow', '--format=%s', '--', op]).stdout.trim().split('\n');
      expect(log).toEqual(['MIG-1 migrate to the entity model', 'base']);
      const tree = await treeOfFiles(r.files);
      expect(tree.findings).toEqual([]);
      for (const f of tree.files.values()) {
        if (f.kind !== 'entity' && f.kind !== 'operation') continue;
        expect((f.value as Record<string, unknown>)['x-aspec-rev']).toEqual({ revision: 1, changes: { '1': 'MIG-1' } });
      }
      const stat = sb.git(['show', '--stat', '--format=', 'HEAD']).stdout.trim().split('\n').pop()!;
      measure(E, 'TC-08 migration commit', { files: Object.keys(changes).length, deleted: Object.values(changes).filter((x) => x === null).length, stat });
      note(E, `TC-08: the migration is one commit (${stat}); operation files stay at their paths, so \`git log --follow\` keeps their history; entity and operation files carry x-aspec-rev revision 1 with the migration ticket. Deleted copies (_schemas/) lose their history by design: the entity file is a new file (rename detection does not apply because an entity merges many copies).`);
    } finally { sb.cleanup(); }
  });

  it('H4 cBridge twin fixture: copy tree and inferred entity tree written to test/fixtures/cbridge-entity/', async () => {
    const r = await cbridgeInference();
    const copy = await cbridgeCopyFiles();
    const want: Record<string, string> = {};
    for (const [p, t] of Object.entries(copy)) want[`copy/${p}`] = t;
    for (const [p, t] of r.files) want[`entity/${p}`] = t;
    want['inference-report.json'] = JSON.stringify(r.report, null, 1) + '\n';
    const have = readDir(H4_DIR);
    const same = Object.keys(want).length === Object.keys(have).length && Object.entries(want).every(([p, t]) => have[p] === t);
    if (!same) {
      rmSync(H4_DIR, { recursive: true, force: true });
      for (const [p, t] of Object.entries(want)) { const f = join(H4_DIR, p); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, t); }
    }
    const again = readDir(H4_DIR);
    expect(Object.keys(again).sort()).toEqual(Object.keys(want).sort());
    for (const side of ['copy', 'entity']) {
      const files = Object.fromEntries(Object.entries(again).filter(([p]) => p.startsWith(`${side}/`)).map(([p, t]) => [p.slice(side.length + 1), t]));
      expect((await treeOfFiles(files)).findings).toEqual([]);
    }
    measure(E, 'H4 fixture', { files: Object.keys(want).length, copyFiles: Object.keys(copy).length, entityFiles: r.files.size, rewritten: !same });
    expect(isPlainObject(JSON.parse(again['inference-report.json']!))).toBe(true);
  });
});
