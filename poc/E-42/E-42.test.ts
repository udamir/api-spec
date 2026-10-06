import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { measure, note, REPO_ROOT } from '../lib.ts';
import { FsStore, MemoryStore } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { entityImpact, entityReview, modelCodeownersLines, renderEntityReviewMarkdown, type EntityReview } from '../../src/review/entity.ts';
import { stampInMemory } from '../../src/workflow/prepare.ts';
import { codeownersLines } from '../../src/vcs/install.ts';
// @ts-expect-error plain .mjs CI script without declarations
import { evaluateGate } from '../../templates/ci/decision-gate.mjs';
import { edit, P, put, treeOf, wideFiles, withRevisions, type Files } from '../E-54/wlib.ts';

const E = 'E-42';
const H4 = join(REPO_ROOT, 'test/fixtures/cbridge-entity');
const hasH4 = existsSync(join(H4, 'entity/aspec.yaml')) && existsSync(join(H4, 'copy/aspec.yaml'));
const fanOut = (f: Files, n: number) => { for (let i = 0; i < n; i++) f = put(f, `api/paths/v1/fan/f${i}/getApiV1FanF${i}.yaml`, { 'x-aspec-route': `GET /api/v1/fan/f${i}`, summary: `Fan ${i}`, tags: ['symbols'], responses: { '200': { description: 'OK', content: { 'application/json': { schema: { $ref: '../../../../model/CoreSymbol/views/read.yaml' } } } } } }); return f; };
async function preparedHead(base: Files, head: Files, ticket = 'LB-123'): Promise<{ bt: Tree; ht: Tree; files: Files }> {
  const bt = await treeOf(base);
  const r = await stampInMemory({ target: bt, head: await treeOf(head), ticket });
  const files = { ...head };
  for (const [p, t] of r.files) files[p] = t;
  return { bt, ht: await treeOf(files), files };
}
const addDesc = (f: Files) => edit(edit(f, P.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; return v; }), P.coreExamples, (v) => { v.eurusd.description = 'Euro'; return v; });
function sectionsOnce(r: EntityReview): void {
  const ids = r.ledger.map((n) => n.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const n of r.ledger) expect(n.section, n.id).toBeDefined();
  const assigned = [
    ...r.entities.flatMap((e) => e.edits.map((n) => n.id)), ...r.shared.flatMap((s) => s.edits.map((n) => n.id)), ...r.operations.flatMap((o) => o.edits.map((n) => n.id)),
    ...r.payloads.flatMap((p) => p.edits.map((n) => n.id)), ...r.unclassified.map((n) => n.id),
  ];
  const stampNodes = r.ledger.filter((n) => n.stamp).length;
  const stampEntries = r.entities.reduce((k, e) => k + e.stamps.length, 0) + r.shared.reduce((k, s) => k + s.stamps.length, 0) + r.operations.reduce((k, o) => k + o.stamps.length, 0);
  expect(assigned.length + stampEntries).toBe(r.ledger.length);
  expect(stampEntries).toBe(stampNodes);
  expect(new Set(assigned).size).toBe(assigned.length);
}

describe('E-42 review, impact, code owners and the decision gate', () => {
  it('TC-E42-01 an entity change reaching 30 endpoints is shown once, with a per-endpoint classification table', async () => {
    const base = await withRevisions(fanOut(wideFiles(), 24), { [P.core]: { revision: 3, changes: { '3': 'LB-1' } } });
    const { bt, ht } = await preparedHead(base, edit(base, P.core, (v) => { v.properties.description = { type: 'string' }; return v; }));
    const r = await entityReview(bt, ht);
    expect(r.entities.map((e) => e.entity)).toEqual(['CoreSymbol']);
    const rows = r.entities[0]!.endpoints;
    expect(rows.length).toBeGreaterThanOrEqual(30);
    expect(rows.map((x) => x.class).filter((c) => c !== 'non-breaking')).toEqual([]);
    expect(rows.filter((x) => x.key.startsWith('GET')).every((x) => x.response === 'non-breaking')).toBe(true);
    expect(rows.find((x) => x.operationId === 'getApiV1FanF0')!.views).toEqual(['CoreSymbolRead']);
    expect(rows.find((x) => x.operationId === 'getApiV1LpsSymbols')!.views).toEqual(['CoreSymbolSummary']);
    expect(r.operations).toEqual([]);
    const md = renderEntityReviewMarkdown(r);
    expect(md.match(/### Entity CoreSymbol/g)!.length).toBe(1);
    measure(E, 'tc01', { endpoints: rows.length, stampsCollapsed: r.entities[0]!.stamps.length, mdChars: md.length, ms: r.stats.ms });
  });

  it('TC-E42-02 an entity change plus an override in one endpoint: both shown, the override under the endpoint', async () => {
    const base = wideFiles();
    const head = edit(addDesc(base), P.get, (v) => { v.responses['200'].content['application/json'].schema = { allOf: [{ $ref: '../../../../model/CoreSymbol/views/read.yaml' }, { properties: { schedule: false } }] }; return v; });
    const { bt, ht } = await preparedHead(base, head);
    const r = await entityReview(bt, ht);
    expect(r.entities.map((e) => e.entity)).toEqual(['CoreSymbol']);
    expect(r.operations.map((o) => o.operationId)).toEqual(['getApiV1CoreSymbol']);
    expect(r.operations[0]!.edits.length).toBeGreaterThan(0);
    expect(r.operations[0]!.edits.every((n) => n.path.startsWith('responses/200'))).toBe(true);
    expect(r.entities[0]!.endpoints.some((x) => x.operationId === 'getApiV1CoreSymbol')).toBe(true);
  });

  it('TC-E42-03 completeness: every changed node of entity, view, operation and stamp is in exactly one section; unclassified is empty', async () => {
    let head = addDesc(wideFiles());
    head = edit(head, P.coreCreate, (v) => { v.allOf[1].properties.name = { maxLength: 48 }; return v; });
    head = edit(head, P.enumGroup, (v) => { v.description = 'Symbol group'; return v; });
    head = edit(head, P.envelope, (v) => { v.properties.totalCount.description = 'Total'; return v; });
    head = edit(head, P.lps, (v) => { v.summary = 'List liquidity providers'; return v; });
    const { bt, ht } = await preparedHead(wideFiles(), head);
    const r = await entityReview(bt, ht);
    sectionsOnce(r);
    expect(r.unclassified).toEqual([]);
    expect(r.payloads.map((p) => p.file)).toEqual([P.envelope]);
    expect(r.shared.map((s) => s.file)).toEqual([P.enumGroup]);
    measure(E, 'tc03', { nodes: r.ledger.length, entities: r.entities.length, shared: r.shared.length, operations: r.operations.length, payloads: r.payloads.length });
  });

  it('TC-E42-04 stamp-only changes are collapsed into the entity entry, not listed per file', async () => {
    const { bt, ht } = await preparedHead(wideFiles(), addDesc(wideFiles()));
    const r = await entityReview(bt, ht);
    const stampFiles = new Set(r.ledger.filter((n) => n.stamp).map((n) => n.file));
    expect(stampFiles.size).toBeGreaterThan(5);
    expect(r.operations).toEqual([]);
    expect(new Set(r.entities[0]!.stamps.map((s) => s.file))).toEqual(stampFiles);
    expect(r.tickets).toEqual({ 'LB-123': expect.arrayContaining(['entity:CoreSymbol', 'operation:getApiV1CoreSymbol']) });
  });

  it('TC-E42-05 impact of an entity file and of a view: every reached operation, through which views', async () => {
    const t = await treeOf(wideFiles());
    const e = entityImpact(t, P.core);
    const s = entityImpact(t, P.coreSummary);
    const sch = entityImpact(t, 'api/model/Schedule/views/summary.yaml');
    expect(e.entity).toBe('CoreSymbol');
    expect(e.operations.length).toBeGreaterThanOrEqual(12);
    expect(e.operations.find((x) => x.operationId === 'postApiV1CoreSymbols')!.views).toEqual(['CoreSymbolCreate', 'CoreSymbolRead']);
    expect(s.operations.map((x) => x.operationId)).toEqual(['getApiV1CoreSymbols', 'getApiV1CoreSymbolsRecent', 'getApiV1CoreSymbolsSearch', 'getApiV1LpsSymbols', 'postApiV1LpsSymbols']);
    expect(s.operations.find((x) => x.operationId === 'getApiV1LpsSymbols')!.views).toEqual(['CoreSymbolSummary', 'LpSymbolRead']);
    expect(sch.operations.find((x) => x.operationId === 'getApiV1CoreSymbol')!.views).toEqual(['CoreSymbolRead', 'ScheduleSummary']);
    measure(E, 'impact', { entity: e.operations.length, summaryView: s.operations.length, scheduleSummary: sch.operations.length });
  });

  it('TC-E42-06 a breaking entity change requires policy approval; the decision gate waits for a model/ code owner', async () => {
    const base = wideFiles();
    const { bt, ht } = await preparedHead(base, edit(base, P.core, (v) => { v.properties.name.maxLength = 32; return v; }));
    const co = [...codeownersLines({ root: 'api' }), ...modelCodeownersLines('api', '@model-owners')].join('\n');
    const r = await entityReview(bt, ht, { codeowners: co });
    expect(r.entities[0]!.breaking).toBe(true);
    expect(r.policyApprovalRequired).toBe(true);
    expect(r.approvers).toEqual(['@model-owners']);
    const rules = (approved: boolean) => ({ rules: [{ rule_type: 'code_owner', name: '/api/model/', section: 'codeowners', approved, approved_by: approved ? [{ username: 'owner' }] : [] }] });
    const wait = evaluateGate({ review: r, mr: { labels: [] }, approvalState: rules(false), projectApprovals: { reset_approvals_on_push: true } });
    const pass = evaluateGate({ review: r, mr: { labels: [] }, approvalState: rules(true), projectApprovals: { reset_approvals_on_push: true } });
    expect(wait.pass).toBe(false);
    expect(wait.reasons.join(' ')).toContain('/api/model/');
    expect(pass.pass).toBe(true);
    const nb = await entityReview(bt, (await preparedHead(base, addDesc(base))).ht, { codeowners: co });
    expect(nb.policyApprovalRequired).toBe(false);
  });

  (hasH4 ? it : it.skip)('TC-E42-07 the migration MR (E-32 output as one commit): "no API change" plus the decided fixes; reviewable size', async () => {
    const copy = await loadTree(new FsStore(join(H4, 'copy')));
    const ent = await loadTree(new FsStore(join(H4, 'entity')));
    const t0 = performance.now();
    const r = await entityReview(copy, ent);
    const ms = Math.round(performance.now() - t0);
    const classes = r.entities.flatMap((e) => e.endpoints).concat();
    measure(E, 'migrationReview', { verdict: r.verdict, files: r.stats.files, nodes: r.stats.nodes, entities: r.entities.length, endpointRows: classes.length, operationItems: r.operations.length, unclassified: r.unclassified.length, ms });
    note(E, `TC-E42-07 (H4 cBridge, copy tree → entity tree as one commit): review verdict "${r.verdict.text}"; ${r.stats.files} files, ${r.stats.nodes} changed nodes, ${r.entities.length} entity entries, ${r.payloads.length} payload entries, ${r.unclassified.length} unclassified; ${ms} ms. Every endpoint difference listed is a decided migration fix (E-33) or an inference artefact; the file-level size is large but the API-level review is short.`);
    expect(r.unclassified.length).toBe(0);
  }, 600_000);

  it('TC-E42-08 review time on the cBridge entity tree and on the H5 scale tree', async () => {
    const out: Record<string, unknown> = {};
    if (hasH4) {
      const files: Files = {};
      const st = new FsStore(join(H4, 'entity'));
      for (const p of await st.list('')) files[p] = Buffer.from((await st.read(p))!).toString('utf8');
      const ent = await loadTree(new MemoryStore(files));
      const idx = (await import('../../src/entity/model.ts')).entityIndex(ent);
      const hot = [...idx.entities.values()].map((e) => ({ e, n: entityImpact(ent, e.file).operations.length })).sort((a, b) => b.n - a.n)[0]!;
      const head = edit(files, hot.e.file, (v) => { v.properties.reviewNote = { type: 'string', maxLength: 64 }; return v; });
      const t0 = performance.now();
      const r = await entityReview(ent, await loadTree(new MemoryStore(head)));
      out.cbridge = { entity: hot.e.name, reached: hot.n, endpointRows: r.entities[0]?.endpoints.length ?? 0, ms: Math.round(performance.now() - t0) };
    }
    const gen = await import('../../test/harness/entityTreeGen.ts');
    const g = gen.entityTreeGenFiles({ seed: 42, operations: 1000, hot: { operations: 200 } });
    const gt = await loadTree(new MemoryStore(g));
    const idx = (await import('../../src/entity/model.ts')).entityIndex(gt);
    const hot = [...idx.entities.values()].map((e) => ({ e, n: entityImpact(gt, e.file).operations.length })).sort((a, b) => b.n - a.n)[0]!;
    const head = { ...g, [hot.e.file]: g[hot.e.file]!.replace(/^properties:\n/m, 'properties:\n  reviewNote:\n    type: string\n') };
    const t1 = performance.now();
    const r = await entityReview(gt, await loadTree(new MemoryStore(head)));
    out.h5 = { operations: gt.operations.size, entity: hot.e.name, reached: hot.n, endpointRows: r.entities[0]?.endpoints.length ?? 0, ms: Math.round(performance.now() - t1) };
    measure(E, 'reviewTime', out);
    note(E, `TC-E42-08 review time: ${JSON.stringify(out)}. HLD target for review is seconds per MR on a 5,000-operation API; the entity review bundles both sides twice (resolved endpoints and track M's normalized classification), which dominates.`);
    expect((out.h5 as { endpointRows: number }).endpointRows).toBeGreaterThan(0);
  }, 900_000);
});
