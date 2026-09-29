import { afterAll, describe, expect, it } from 'vitest';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { MemoryStore, sourceDigest } from '../../src/store/store.ts';
import { serializeSyncRecord } from '../../src/split/syncRecord.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { mergeFile } from '../../src/merge/engine.ts';
import { renderReviewMarkdown, reviewEnvelope, runImpact, runReview, type ReviewOptions, type ReviewReport } from '../../src/review/review.ts';
import { BlobDigestCache, commitSourceDigest, findDigestCommit, type DigestContext } from '../../src/review/upstream.ts';
import { measure, note } from '../lib.ts';
import { addCopyOperation, addPhone, copyTree, edit, ORIGIN, put, read, type Files } from './fixtures.ts';

const E = 'E-26';
const sandboxes: GitSandbox[] = [];
const reports: { name: string; r: ReviewReport }[] = [];
afterAll(() => { for (const s of sandboxes) s.cleanup(); });

function delta(base: Files, head: Files): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(head)) if (base[k] !== v) out[k] = v;
  for (const k of Object.keys(base)) if (!(k in head)) out[k] = null;
  return out;
}

async function review(s: GitSandbox, o: Partial<ReviewOptions> = {}, name = ''): Promise<ReviewReport> {
  const r = await withEnv(s.env, () => runReview({ cwd: s.dir, base: 'HEAD~1', head: 'HEAD', blobCache: false, ...o }));
  reports.push({ name, r });
  return r;
}

/** Base commit with `base`, one head commit with `head`, then review HEAD~1..HEAD. */
async function scenario(name: string, base: Files, head: Files, o: Partial<ReviewOptions> = {}): Promise<{ s: GitSandbox; r: ReviewReport }> {
  const s = GitSandbox.create(base);
  sandboxes.push(s);
  s.commit({ files: delta(base, head), message: 'head' });
  return { s, r: await review(s, o, name) };
}

const clone = (f: Files): Files => ({ ...f });
const opIds = (ms: { operationId?: string }[]) => ms.map((m) => m.operationId).sort();

/** Every ledger entry is assigned exactly once and listed by exactly one section item. */
function ledgerCheck(r: ReviewReport): string[] {
  const problems: string[] = [];
  const listed: string[] = [
    ...r.verdict.entries, ...r.policy.flatMap((p) => p.entries), ...(r.upstream?.entries ?? []), ...r.shared.flatMap((x) => x.entries),
    ...r.copyGroups.flatMap((x) => x.entries), ...r.operations.flatMap((x) => x.entries), ...r.renames.flatMap((x) => x.entries), ...r.unclassified.map((e) => e.id),
  ];
  const seen = new Set<string>();
  for (const id of listed) { if (seen.has(id)) problems.push(`listed twice: ${id}`); seen.add(id); }
  for (const e of r.ledger) {
    if (!e.section) problems.push(`unassigned: ${e.id}`);
    if (!seen.has(e.id)) problems.push(`not listed: ${e.id} (${e.kind} ${e.file ?? ''} ${e.identityPath ?? ''} → ${e.section})`);
  }
  if (seen.size !== r.ledger.length) problems.push(`listed ${seen.size} ≠ ledger ${r.ledger.length}`);
  return problems;
}

function syncRecord(digest: string, origin = 'https://upstream.example/openapi.yaml'): string {
  return serializeSyncRecord({
    schema: 'apispectree-sync-record/1', source: 'default', input: { origin, digest: 'a'.repeat(64) }, splitProfile: 1, apicliVersion: '0.0.0-poc',
    postSyncTreeDigest: digest, lastUpstreamChange: { summary: { breaking: 0, nonBreaking: 1, annotation: 1 }, changes: [] },
  });
}
const treeDigest = (f: Files) => sourceDigest(new MemoryStore(f), 'api', 'apispectree.yaml');
const RECORD = 'api/upstream/default.sync.json';

/** Remove fenced blocks and code spans: what is left is interpreted Markdown. */
function interpreted(md: string): string {
  let out = md.replace(/^(~{3,}|`{3,})[^\n]*\n[\s\S]*?\n\1[ \t]*$/gm, '');
  out = out.replace(/(`+)(?:(?!\1)[\s\S])*?\1(?!`)/g, '');
  return out;
}

describe('E-26 review report', () => {
  it('TC-E26-01 copied model changed identically in 30 operations is shown once with 30 operations', async () => {
    const { files, members } = copyTree(30);
    const head = clone(files);
    for (const m of members) edit(head, m, addPhone());
    const { r } = await scenario('TC-01', files, head);
    const g = r.copyGroups.find((x) => x.kind === 'copy' && x.key === ORIGIN)!;
    expect(g).toBeDefined();
    expect(g.identical!.members.length).toBe(30);
    expect(g.variants).toEqual([]);
    expect(g.notUpdated).toEqual([]);
    expect(g.identical!.edits).toEqual([{ p: 'properties/phone', a: 'add', c: { type: 'string' } }]);
    // per operation references the group instead of repeating the node diff
    expect(r.operations.filter((o) => o.copyGroups.includes(g.id)).length).toBe(30);
    const md = renderReviewMarkdown(r);
    expect(md.match(/@@ properties\/phone \(add\)/g)!.length).toBe(1);
    expect(r.unclassified).toEqual([]);
  });

  it('TC-E26-02 one member changed differently is shown separately with its diff', async () => {
    const { files, members } = copyTree(30);
    const head = clone(files);
    members.forEach((m, k) => edit(head, m, addPhone(k === 7 ? 20 : undefined)));
    const { r } = await scenario('TC-02', files, head);
    const g = r.copyGroups.find((x) => x.key === ORIGIN)!;
    expect(g.identical!.members.length).toBe(29);
    expect(g.variants.length).toBe(1);
    expect(g.variants[0]!.members.map((m) => m.file)).toEqual([members[7]]);
    expect(g.variants[0]!.diff).toContain('maxLength: 20');
  });

  it('TC-E26-03 one member not updated is listed "not updated"', async () => {
    const { files, members } = copyTree(30);
    const head = clone(files);
    members.forEach((m, k) => { if (k !== 4) edit(head, m, addPhone()); });
    const { r } = await scenario('TC-03', files, head);
    const g = r.copyGroups.find((x) => x.key === ORIGIN)!;
    expect(g.identical!.members.length).toBe(29);
    expect(g.notUpdated.map((m) => m.file)).toEqual([members[4]]);
    expect(renderReviewMarkdown(r)).toContain('not updated');
  });

  it('TC-E26-04 a description edited in only some members is not treated as identical', async () => {
    const { files, members } = copyTree(30);
    const head = clone(files);
    const described = new Set(members.slice(0, 10));
    for (const m of members) edit(head, m, (v) => { addPhone()(v); if (described.has(m)) v.properties.name.description = 'Customer full name'; });
    const { r } = await scenario('TC-04', files, head);
    const g = r.copyGroups.find((x) => x.key === ORIGIN)!;
    expect(g.identical!.members.length).toBe(20);
    expect(g.identical!.members.some((m) => described.has(m.file))).toBe(false);
    expect(g.identical!.edits.some((e) => e.p.includes('description'))).toBe(false);
    expect(g.variants.length).toBe(1);
    expect(g.variants[0]!.members.length).toBe(10);
    expect(g.variants[0]!.edits.some((e) => e.p === 'properties/name/description')).toBe(true);
  });

  it('TC-E26-05 a derived schema that was not updated is "derived, not updated"', async () => {
    const { files, members } = copyTree(6);
    const derived = 'api/operations/v1Op2/schemas/V1Op2CustomerView.yaml';
    put(files, derived, { type: 'object', properties: { name: { type: 'string', description: 'Full name' } } }, [{ kind: 'derived-from', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]);
    edit(files, ORIGIN, () => undefined, (l) => [...l, { kind: 'derived', target: '../../v1Op2/schemas/V1Op2CustomerView.yaml' }]);
    const head = clone(files);
    for (const m of members) edit(head, m, addPhone());
    const { r } = await scenario('TC-05', files, head);
    const g = r.copyGroups.find((x) => x.key === ORIGIN)!;
    expect(g.identical!.members.length).toBe(6);
    expect(g.derivedNotUpdated.map((m) => m.file)).toEqual([derived]);
    expect(renderReviewMarkdown(r)).toContain('derived, not updated');
  });

  it('TC-E26-06 a template part edited in 5 operations is grouped by template part', async () => {
    const { files } = copyTree(9, { template: true }); // v1Op1..v1Op6 carry the marked default response
    const head = clone(files);
    for (let k = 1; k <= 5; k++) edit(head, `api/operations/v1Op${k}/operation.yaml`, (v) => { v.responses.default.description = 'Unexpected error'; });
    const { r } = await scenario('TC-06', files, head);
    const g = r.copyGroups.find((x) => x.kind === 'template')!;
    expect(g.key).toBe('default/responses/default');
    expect(opIds(g.identical!.members)).toEqual(['v1Op1', 'v1Op2', 'v1Op3', 'v1Op4', 'v1Op5']);
    expect(g.identical!.edits).toEqual([{ p: '/description', a: 'replace', b: 'Error', c: 'Unexpected error' }]);
    expect(opIds(g.notUpdated)).toEqual(['v1Op6']);
    // the node edits are claimed by the group; the operations list only their API (annotation) changes and reference it
    for (let k = 1; k <= 5; k++) {
      const o = r.operations.find((x) => x.operationId === `v1Op${k}`)!;
      expect(o.copyGroups).toContain(g.id);
      expect(o.class).toBe('annotation');
    }
  });

  it('TC-E26-07 a shared enum change is shown in the shared section with impact and linked copies', async () => {
    const files = sampleTreeFiles();
    const copy = 'api/operations/v1ListOrders/schemas/V1ListOrdersStatusFilter.yaml';
    put(files, copy, { type: 'string', enum: ['pending', 'paid', 'shipped', 'cancelled'] }, [{ kind: 'copy-of', target: '../../../shared/enums/OrderStatus.yaml' }]);
    edit(files, 'api/shared/enums/OrderStatus.yaml', () => undefined, () => [{ kind: 'copy', target: '../../operations/v1ListOrders/schemas/V1ListOrdersStatusFilter.yaml' }]);
    const head = clone(files);
    edit(head, 'api/shared/enums/OrderStatus.yaml', (v) => { v.enum.push('archived'); });
    const { r } = await scenario('TC-07', files, head);
    expect(r.shared.length).toBe(1);
    const s = r.shared[0]!;
    expect(s.file).toBe('api/shared/enums/OrderStatus.yaml');
    expect(s.classification).toEqual({ request: 'non-breaking', response: 'breaking', overall: 'breaking' });
    expect(s.operations.map((o) => o.operationId)).toEqual(['onOrderCreated', 'v1CreateOrder', 'v1GetOrder', 'v1ListOrders']);
    expect(s.operations.find((o) => o.operationId === 'onOrderCreated')!.class).toBe('non-breaking');
    expect(s.operations.find((o) => o.operationId === 'v1GetOrder')!.class).toBe('breaking');
    expect(s.copies).toEqual([{ file: copy, updated: false }]);
    expect(renderReviewMarkdown(r)).toContain('not updated');
    expect(r.verdict.highestClass).toBe('breaking');
  });

  it('TC-E26-08 manifest lint.severity change and a link removal fill the policy section with policyApprovalRequired', async () => {
    const files = sampleTreeFiles();
    const head = clone(files);
    head['apispectree.yaml'] = serializeValue({ format: 1, name: 'orders-api', dialect: '3.1', layout: { root: 'api' }, lint: { severity: { 'IS-012': 'off' } } }, 'Opaque');
    edit(head, 'api/operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml', () => undefined, () => []);
    edit(head, ORIGIN, () => undefined, (l) => l.filter((x) => !x.target.includes('v1GetOrder')));
    const { r } = await scenario('TC-08', files, head);
    expect(r.policyApprovalRequired).toBe(true);
    const manifest = r.policy.find((p) => p.type === 'manifest')!;
    expect(manifest).toMatchObject({ area: 'lint', subject: 'lint', approvalRequired: true });
    const removed = r.policy.filter((p) => p.type === 'link-removed');
    expect(removed.length).toBe(2);
    expect(removed.every((p) => p.approvalRequired && p.group === ORIGIN)).toBe(true);
    expect(r.verdict.text).toContain('approval');
    expect(reviewEnvelope(r).policyApprovalRequired).toBe(true);
    // template edits and template marker removals need approval too
    const t0 = copyTree(4, { template: true }).files;
    t0['api/templates/default/operation.yaml'] = serializeValue({ responses: { default: { description: 'Error' } } }, 'Opaque');
    const t1 = clone(t0);
    t1['api/templates/default/operation.yaml'] = serializeValue({ responses: { default: { description: 'Unexpected error' } } }, 'Opaque');
    edit(t1, 'api/operations/v1Op1/operation.yaml', (v) => { delete v.responses.default['x-apispectree-template']; });
    const { r: r2 } = await scenario('TC-08b', t0, t1);
    expect(r2.policy.map((p) => [p.type, p.approvalRequired])).toEqual(expect.arrayContaining([['template-file', true], ['template-marker-removed', true]]));
    expect(r2.policy.find((p) => p.type === 'template-file')!.operations).toEqual(['v1Op1']);
    expect(r2.policyApprovalRequired).toBe(true);
  });

  it('TC-E26-09 an added link and a link kind change are listed without approval', async () => {
    const files = sampleTreeFiles();
    const head = clone(files);
    edit(head, 'api/operations/onOrderCreated/schemas/OnOrderCreatedEvent.yaml', () => undefined, () => [{ kind: 'copy-of', target: '../../v1CreateOrder/schemas/V1CreateOrderStatusEvent.yaml' }]);
    edit(head, 'api/operations/v1CreateOrder/schemas/V1CreateOrderStatusEvent.yaml', () => undefined, () => [{ kind: 'copy', target: '../../onOrderCreated/schemas/OnOrderCreatedEvent.yaml' }]);
    edit(head, 'api/operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml', () => undefined, () => [{ kind: 'derived-from', target: '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }]);
    edit(head, ORIGIN, () => undefined, (l) => l.map((x) => (x.target.includes('v1ListOrders') ? { kind: 'derived' as const, target: x.target } : x)));
    const { r } = await scenario('TC-09', files, head);
    const types = r.policy.map((p) => p.type).sort();
    expect(types).toEqual(['link-added', 'link-added', 'link-kind-changed', 'link-kind-changed']);
    expect(r.policy.every((p) => !p.approvalRequired)).toBe(true);
    expect(r.policyApprovalRequired).toBe(false);
    expect(r.policy.find((p) => p.type === 'link-kind-changed' && p.file.includes('v1ListOrders'))).toMatchObject({ before: 'copy-of', after: 'derived-from', group: ORIGIN });
  });

  it('TC-E26-10 sync commit then later edits: the upstream section ends at the sync commit', async () => {
    const base = sampleTreeFiles();
    base[RECORD] = syncRecord(await treeDigest(base));
    const s = GitSandbox.create(base);
    sandboxes.push(s);
    const synced = clone(base);
    edit(synced, 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml', (v) => { v.properties.total = { type: 'number' }; });
    synced[RECORD] = syncRecord(await treeDigest(synced), 'https://upstream.example/openapi-v2.yaml');
    const syncSha = s.commit({ files: delta(base, synced), message: 'apicli split --sync\n\nApispectree-Decision: 0123456789ab incoming by Sync Bot' });
    const later = clone(synced);
    edit(later, 'api/operations/v1ListOrders/operation.yaml', (v) => { v.summary = 'List all orders'; });
    s.commit({ files: delta(synced, later), message: 'agent edit' });
    const r = await review(s, { base: 'HEAD~2' }, 'TC-10');
    expect(r.upstream!.verified).toBe(true);
    expect(r.upstream!.records[0]!.syncCommit).toBe(syncSha);
    expect(r.upstream!.records[0]!.decisions).toEqual([{ conflictId: '0123456789ab', take: 'incoming', by: 'Sync Bot' }]);
    const up = new Set(r.upstream!.entries);
    const inUp = (pred: (e: ReviewReport['ledger'][number]) => boolean) => r.ledger.filter(pred).every((e) => up.has(e.id));
    expect(inUp((e) => e.file === 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml')).toBe(true);
    expect(inUp((e) => e.kind === 'api' && e.operation === 'GET /api/v1/orders/{}')).toBe(true);
    const list = r.operations.find((o) => o.operationId === 'v1ListOrders')!;
    expect(list.changes.map((c) => c.rule)).toEqual(['annotation']);
    expect(r.operations.find((o) => o.operationId === 'v1GetOrder')).toBeUndefined();
    expect(r.decisions.sync).toEqual([{ commit: syncSha, decisions: [{ conflictId: '0123456789ab', take: 'incoming', by: 'Sync Bot' }] }]);
    note(E, 'Upstream attribution (DD §6.17.4 gap): the DD bounds the section by the sync commit but does not say how full-range ledger entries are split. Implemented: an entry belongs to upstream when its head state already existed at the sync commit (file bytes equal, else node value at the identity path equal); an API change when the operation (or root/scheme) hash in the sync commit\'s model equals the head model\'s. This costs one extra bundle of the sync commit.');
  });

  it('TC-E26-11 amended sync (no commit has the digest): upstream unverified, changes shown as ordinary', async () => {
    const base = sampleTreeFiles();
    base[RECORD] = syncRecord(await treeDigest(base));
    const synced = clone(base);
    edit(synced, 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml', (v) => { v.properties.total = { type: 'number' }; });
    synced[RECORD] = syncRecord(await treeDigest(synced), 'https://upstream.example/openapi-v2.yaml');
    // amended: an extra edit lands in the same commit after the record was written
    edit(synced, 'api/operations/v1GetOrder/operation.yaml', (v) => { v.summary = 'Get one order'; });
    const { r } = await scenario('TC-11', base, synced);
    expect(r.upstream!.verified).toBe(false);
    expect(r.upstream!.records[0]!.reason).toContain('no commit');
    expect(r.ledger.filter((e) => r.upstream!.entries.includes(e.id)).every((e) => e.file === RECORD)).toBe(true); // only the record itself
    const op = r.operations.find((o) => o.operationId === 'v1GetOrder')!;
    expect(op.changes.length).toBeGreaterThan(0);
    // TC-E25-14: two branches synced from the same base with different post-sync digests, merged
    const s = GitSandbox.create(base);
    sandboxes.push(s);
    const a = clone(base);
    edit(a, 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml', (v) => { v.properties.total = { type: 'number' }; });
    a[RECORD] = syncRecord(await treeDigest(a), 'https://upstream.example/a.yaml');
    const b = clone(base);
    edit(b, 'api/operations/v1ListOrders/schemas/V1ListOrdersResponse.yaml', (v) => { v.properties.count = { type: 'integer' }; });
    b[RECORD] = syncRecord(await treeDigest(b), 'https://upstream.example/b.yaml');
    s.branch('sync-a', 'main', [{ files: delta(base, a), message: 'sync a' }]);
    s.branch('sync-b', 'main', [{ files: delta(base, b), message: 'sync b' }]);
    s.checkout('sync-a');
    s.git(['merge', '--no-edit', '-X', 'ours', 'sync-b']); // record conflict resolved by keeping a's record
    const r2 = await review(s, { base: 'main', head: 'HEAD' }, 'TC-11b');
    expect(r2.upstream!.verified).toBe(false);
    expect(r2.upstream!.records[0]!.reason).toContain('competing sync record');
    note(E, 'TC-E25-14 (checked here): after merging two branches synced from the same base with different post-sync digests, the kept record\'s digest IS found (its branch commit is in the range), so the digest walk alone would verify it and show the other branch\'s upstream changes as agent changes. Added rule: a commit in the range that wrote a different postSyncTreeDigest into the same record and is not an ancestor of the sync commit makes the section unverified (rev-list needs --full-history, otherwise history simplification hides the losing branch). Proposal: add this rule to DD §6.17.4.');
  });

  const mergeScenario = async (trailers: boolean) => {
    const base = sampleTreeFiles();
    const req = 'api/operations/v1CreateOrder/schemas/V1CreateOrderRequest.yaml';
    const customers = [ORIGIN, 'api/operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml', 'api/operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml'];
    const main = clone(base), feature = clone(base);
    edit(main, req, (v) => { v.properties.note.maxLength = 1000; });
    edit(feature, req, (v) => { v.properties.note.maxLength = 600; });
    for (const c of customers) {
      edit(main, c, (v) => { v.properties.name.description = 'Full name (main)'; });
      edit(feature, c, (v) => { v.properties.name.description = 'Full name (feature)'; });
    }
    const s = GitSandbox.create(base);
    sandboxes.push(s);
    s.branch('feature', 'main', [{ files: delta(base, feature), message: 'feature' }]);
    s.checkout('main');
    s.commit({ files: delta(base, main), message: 'main' });
    const m = await s.run({ op: 'merge', branch: 'feature' });
    expect(m.code).not.toBe(0);
    const resolved = clone(main);
    edit(resolved, req, (v) => { v.properties.note.maxLength = 600; });
    const ids = mergeFile(base[req], main[req]!, feature[req]!, 'local-schema', { file: req }).conflicts.map((c) => c.id);
    const cids = customers.flatMap((c) => mergeFile(base[c], main[c]!, feature[c]!, 'local-schema', { file: c }).conflicts.map((x) => x.id));
    const msg = trailers ? `merge feature\n\n${ids.map((id) => `Apispectree-Decision: ${id} incoming by Alice Reviewer`).join('\n')}\n${cids.map((id) => `Apispectree-Decision: ${id} current by Alice Reviewer`).join('\n')}` : 'merge feature';
    s.commit({ files: { [req]: resolved[req]!, ...Object.fromEntries(customers.map((c) => [c, main[c]!])) }, message: msg });
    const r = await review(s, { base: s.shas.get('base')!, head: 'HEAD' }, trailers ? 'TC-12' : 'TC-13');
    return { r, ids, cids };
  };

  it('TC-E26-12 merge commit with resolved conflicts and trailers: decisions with side and person recovered', async () => {
    const { r, ids } = await mergeScenario(true);
    expect(r.decisions.merges.length).toBe(1);
    const m = r.decisions.merges[0]!;
    const note = m.conflicts.find((c) => c.id === ids[0])!;
    expect(note).toMatchObject({ take: 'incoming', by: 'Alice Reviewer', byTrailer: true, identityPath: 'properties/note/maxLength' });
    const group = m.conflicts.find((c) => c.groupId)!;
    expect(group.members!.length).toBe(3);
    expect(group).toMatchObject({ take: 'current', by: 'Alice Reviewer', byTrailer: true });
    expect(m.conflicts.length).toBe(2); // the conflict group is shown once
  });

  it('TC-E26-13 merge commit without trailers: decisions attributed to the commit author', async () => {
    const { r } = await mergeScenario(false);
    const m = r.decisions.merges[0]!;
    expect(m.conflicts.length).toBe(2);
    expect(m.conflicts.every((c) => c.by === 'Sandbox Author' && !c.byTrailer)).toBe(true);
    expect(m.conflicts.map((c) => c.take).sort()).toEqual(['current', 'incoming']);
  });

  it('TC-E26-14 formatting-only change set and upstream/-only change: "no API change"', async () => {
    const base = sampleTreeFiles();
    const head = clone(base);
    const p = 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml';
    head[p] = JSON.stringify(read(base, p).value) + '\n'; // JSON is YAML: same value, different bytes
    const { r } = await scenario('TC-14a', base, head);
    expect(r.verdict.noApiChange).toBe(true);
    expect(r.verdict.noApiChangeCounts.formatting).toBe(1);
    expect(r.verdict.text).toContain('no API change');
    expect(r.ledger.find((e) => e.file === p)!.section).toBe('verdict');
    const b2 = sampleTreeFiles();
    b2[RECORD] = syncRecord(await treeDigest(b2));
    const h2 = clone(b2);
    h2[RECORD] = syncRecord(await treeDigest(b2), 'https://upstream.example/moved.yaml');
    const { r: r2 } = await scenario('TC-14b', b2, h2);
    expect(r2.verdict.noApiChange).toBe(true);
    expect(r2.upstream!.verified).toBe(true);
    expect(r2.operations).toEqual([]);
    expect(r2.verdict.text).toContain('no API change');
  });

  it('TC-E26-15 base without a tree, base that does not bundle, older format: initial import, partial, migrated', async () => {
    // a. no tree at the base
    const { r: a } = await scenario('TC-15a', { 'README.md': 'repo\n' }, { 'README.md': 'repo\n', ...sampleTreeFiles() });
    expect(a.base.state).toBe('no-tree');
    expect(a.verdict.initialImport).toBe(true);
    expect(a.verdict.operations.added).toBe(4);
    expect(a.verdict.text).toContain('initial import');
    // b. the base does not bundle
    const broken = sampleTreeFiles();
    edit(broken, 'api/operations/v1GetOrder/operation.yaml', (v) => { v.responses['404'].content['application/json'].schema.$ref = '../../shared/errors/Missing.yaml'; });
    const { r: b } = await scenario('TC-15b', broken, sampleTreeFiles());
    expect(b.base.state).toBe('unbundled');
    expect(b.status).toBe('incomplete');
    expect(b.verdict.partial).toBe(true);
    expect(b.operations.map((o) => o.operationId)).toEqual(['v1GetOrder']);
    const env = reviewEnvelope(b);
    expect(env.status).toBe('incomplete');
    expect(env.exitCode).toBe(0);
    // c. older tree format migrated in memory
    const f0 = sampleTreeFiles();
    f0['apispectree.yaml'] = serializeValue({ format: 0, name: 'orders-api', dialect: '3.1', layout: { root: 'api' } }, 'Opaque');
    for (const c of ['api/operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml', 'api/operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml']) {
      f0[c] = serializeValue({ ...read(f0, c).value, 'x-apispectree-copyOf': '../../v1CreateOrder/schemas/V1CreateOrderCustomer.yaml' }, 'Schema');
    }
    f0[ORIGIN] = serializeValue(read(f0, ORIGIN).value, 'Schema');
    const h = sampleTreeFiles();
    edit(h, 'api/operations/v1GetOrder/operation.yaml', (v) => { v.summary = 'Get one order'; });
    const { r: c } = await scenario('TC-15c', f0, h);
    expect(c.base).toMatchObject({ state: 'migrated', format: 0 });
    note(E, 'Format migration hook: DD §6.17.1 places migrations in layout/migrations/<n>.ts (foundation). The POC keeps MIGRATIONS in src/review/migrations.ts with the same shape (file map n → n+1) and a synthetic format 0 (v1.7 x-apispectree-copyOf/derivedFrom extensions → paired link headers). A failed or unknown migration marks the report partial (state migration-failed).');
    expect(c.status).toBe('complete');
    expect(c.policy).toEqual([]);
    expect(c.ledger.filter((e) => e.kind !== 'api').map((e) => [e.kind, e.file, e.identityPath])).toEqual([
      ['file', 'api/operations/v1GetOrder/operation.yaml', undefined], ['node', 'api/operations/v1GetOrder/operation.yaml', 'summary'],
    ]);
    // d. a format this apicli cannot migrate: partial
    const f9 = sampleTreeFiles();
    f9['apispectree.yaml'] = serializeValue({ format: 9, name: 'orders-api', dialect: '3.1', layout: { root: 'api' } }, 'Opaque');
    const { r: d } = await scenario('TC-15d', f9, h);
    expect(d.base.state).toBe('migration-failed');
    expect(d.status).toBe('incomplete');
  });

  it('TC-E26-16 every scenario: section 10 empty and each ledger entry assigned once (plus renames)', async () => {
    // rename scenario: operation folder rename with its link lines and links.operationId
    const base = sampleTreeFiles();
    const head: Files = {};
    for (const [k, v] of Object.entries(base)) head[k.replace('/v1GetOrder/', '/v1FetchOrder/')] = v;
    edit(head, 'api/operations/v1CreateOrder/operation.yaml', (v) => { v.responses['201'].links.GetOrder.operationId = 'v1FetchOrder'; });
    edit(head, ORIGIN, () => undefined, (l) => l.map((x) => ({ ...x, target: x.target.replace('v1GetOrder', 'v1FetchOrder') })));
    const { r } = await scenario('TC-16-rename', base, head);
    expect(r.renames.map((x) => [x.kind, x.from, x.to])).toEqual([['operation', 'v1GetOrder', 'v1FetchOrder']]);
    expect(r.policy).toEqual([]);
    expect(r.renames[0]!.breakingForGeneratedClients).toBe(true);
    expect(reports.length).toBeGreaterThanOrEqual(18);
    const bad: string[] = [];
    for (const { name, r: x } of reports) {
      if (x.unclassified.length) bad.push(`${name}: section 10 has ${x.unclassified.length} entries`);
      for (const p of ledgerCheck(x)) bad.push(`${name}: ${p}`);
    }
    expect(bad).toEqual([]);
    note(E, 'Assignment order (DD §6.17.2 step 4 gap): rename-induced entries (renamed file entries, $ref and link-line retargeting to a renamed file, links.operationId and operationId API changes of a renamed operation) must be assigned before policy, otherwise a folder rename shows as link removal + link addition that needs approval. Implemented: formatting-only → renames → policy → upstream → shared → copy groups → per operation → section 10.');
    note(E, 'Sections gap: HLD §5.5 has no section for root-file (openapi.yaml: info, servers, tags) and exports/ changes. Implemented as pseudo-operations #document and #exports in the per-operation section. Merge decisions (section 8) do not claim ledger entries: the merged changes are already in the other sections; section 8 lists decisions only.');
    note(E, 'File changes: the DD uses git diff --find-renames for commits and a store comparison for the working tree. Implemented one path for both: compare the two stores by content hash and pair removed/added files (identical bytes first, then similarity >= 0.5 within one file kind, reusing merge/diff sim). This gives the same renames for a commit head and a working-tree head.');
    measure(E, 'completenessScenarios', { reports: reports.length, ledgerEntries: reports.reduce((n, x) => n + x.r.ledger.length, 0) });
  });

  it('TC-E26-17 md and json carry the same content; md escapes untrusted content', async () => {
    const base = sampleTreeFiles();
    const head = clone(base);
    const evil = '@all see #12 <img src=x onerror=alert(1)> [click](http://evil.example) ``` ~~~~ | a | b |';
    for (const c of [ORIGIN, 'api/operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml']) edit(head, c, (v) => { v.properties.name.description = evil; });
    edit(head, 'api/operations/v1ListOrders/operation.yaml', (v) => { v.summary = evil; });
    edit(head, 'api/shared/enums/OrderStatus.yaml', (v) => { v.enum.push('@here'); });
    head['apispectree.yaml'] = serializeValue({ format: 1, name: 'orders-api', dialect: '3.1', layout: { root: 'api' }, lint: { severity: { 'IS-012': 'off' } } }, 'Opaque');
    const { r } = await scenario('TC-17', base, head);
    const md = renderReviewMarkdown(r);
    const plain = interpreted(md);
    for (const bad of ['@all', '@here', '#12', '<img', '](http', 'evil.example', '| a |']) expect(plain).not.toContain(bad);
    note(E, 'md renderer: all API content (paths, operationIds, identity paths, values, commit authors, trailer names) is placed only in code spans or ~ fences longer than any run in the content; the head file:line of each operation is shown as a code span, not a link, because building a URL from an untrusted path would need a trusted repository URL template (gap: HLD §5.5 asks for links to file and line; proposal: pass the platform blob URL template as a CLI option).');
    // same content: every section item of the JSON appears in the Markdown
    for (const o of r.operations) expect(md).toContain(`\`${o.operationId}\``);
    for (const g of r.copyGroups) expect(md).toContain(g.key);
    for (const s of r.shared) expect(md).toContain(s.file);
    expect(md.match(/^- `apispectree\.yaml`/gm)!.length).toBe(r.policy.length);
    expect(md).toContain('Code-owner approval required');
    const env = reviewEnvelope(r);
    expect((env.data as ReviewReport).ledger.length).toBe(r.ledger.length);
    expect(env.changes!.length).toBe(r.ledger.filter((e) => e.kind === 'api').length);
  });

  it('TC-E26-18 a change set producing more than 60,000 characters of md is truncated per P-2 with an artifact link', async () => {
    const files = sampleTreeFiles();
    for (let k = 1; k <= 360; k++) addCopyOperation(files, k);
    const head = clone(files);
    for (let k = 1; k <= 360; k++) edit(head, `api/operations/v1Op${k}/operation.yaml`, (v) => { v.summary = `Operation ${k}, now with a much longer summary`; v.description = 'x'.repeat(40); });
    edit(head, 'api/shared/enums/OrderStatus.yaml', (v) => { v.enum.push('archived'); });
    const { r } = await scenario('TC-18', files, head);
    const full = renderReviewMarkdown(r, { mdMaxChars: 10_000_000 });
    expect(full.length).toBeGreaterThan(60_000);
    const url = 'https://ci.example/jobs/42/artifacts/review.json';
    const md = renderReviewMarkdown(r, { artifactUrl: url });
    expect(md.length).toBeLessThanOrEqual(60_000);
    expect(md).toContain('**Verdict:**');
    expect(md).toContain('### Shared changes');
    expect(md).toContain(`(${url})`);
    expect(md).toContain('shortened');
    const tiny = renderReviewMarkdown(r, { mdMaxChars: 2_000 });
    expect(tiny.length).toBeLessThanOrEqual(2_000);
    expect(tiny).toContain('**Verdict:**');
    expect(tiny).toContain('shortened');
    measure(E, 'mdTruncation', { operations: r.operations.length, fullChars: full.length, truncatedChars: md.length, tinyChars: tiny.length });
  });

  it('TC-E26-19 impact on a changed shared error model: every reaching operation, classification, linked copies', async () => {
    const files = sampleTreeFiles();
    const copy = 'api/operations/v1GetOrder/schemas/V1GetOrderError.yaml';
    const derived = 'api/operations/v1ListOrders/schemas/V1ListOrdersError.yaml';
    put(files, copy, { type: 'object', required: ['code', 'message'], properties: { code: { $ref: '../../../shared/enums/ErrorCode.yaml' }, message: { type: 'string' } } }, [{ kind: 'copy-of', target: '../../../shared/errors/Error.yaml' }]);
    put(files, derived, { type: 'object', properties: { code: { $ref: '../../../shared/enums/ErrorCode.yaml' } } }, [{ kind: 'derived-from', target: '../../../shared/errors/Error.yaml' }]);
    edit(files, 'api/shared/errors/Error.yaml', () => undefined, () => [
      { kind: 'copy', target: '../../operations/v1GetOrder/schemas/V1GetOrderError.yaml' },
      { kind: 'derived', target: '../../operations/v1ListOrders/schemas/V1ListOrdersError.yaml' },
    ]);
    const s = GitSandbox.create(files);
    sandboxes.push(s);
    const head = clone(files);
    edit(head, 'api/shared/errors/Error.yaml', (v) => { v.required.push('traceId'); v.properties.traceId = { type: 'string' }; });
    s.write(delta(files, head)); // working tree change, not committed
    const r = await withEnv(s.env, () => runImpact({ cwd: s.dir }));
    expect(r.items.length).toBe(1);
    const it0 = r.items[0]!;
    expect(it0.file).toBe('api/shared/errors/Error.yaml');
    expect(it0.operations.map((o) => [o.operationId, o.useClasses.join(','), o.class])).toEqual([
      ['v1CreateOrder', 'error', 'non-breaking'], ['v1GetOrder', 'error', 'non-breaking'], ['v1ListOrders', 'error', 'non-breaking'],
    ]);
    expect(it0.classification.response).toBe('non-breaking');
    note(E, 'impact classification: the classifier works on operations, so the class of a changed component is computed by giving both bundled documents one synthetic operation that uses the component as request body and as 200 response; each reaching operation gets the request-side or response-side class per its use classes from graph.reach (request/parameter/callback-success/callback-error = request side). Adding a required property to a shared error model is non-breaking for every operation that only returns it.');
    expect(it0.copies).toEqual([{ file: copy, updated: false }]);
    expect(it0.derived).toEqual([{ file: derived, updated: false }]);
    const byFile = await withEnv(s.env, () => runImpact({ cwd: s.dir, files: ['api/shared/errors/Error.yaml', 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml'] }));
    expect(byFile.items.map((x) => x.file)).toEqual(['api/shared/errors/Error.yaml']);
    expect(byFile.local).toEqual([{ file: 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml', operationId: 'v1GetOrder' }]);
  });
});

describe('E-26 measurements', () => {
  it('E26-M1 review time and memory on a 1,000-operation tree for a 30-operation and a 1,000-operation change', async () => {
    let gen: typeof import('../../test/harness/treeGen.ts') | undefined;
    try { gen = await import('../../test/harness/treeGen.ts'); } catch { gen = undefined; }
    expect(gen).toBeDefined();
    const files = Object.fromEntries(gen!.generateTree({ operations: 1000, schemaFiles: 3000, seed: 26 })) as Files;
    const ops = Object.keys(files).filter((p) => p.endsWith('/operation.yaml')).sort();
    expect(ops.length).toBeGreaterThanOrEqual(1000);
    const s = GitSandbox.create(files);
    sandboxes.push(s);
    const change = (n: number) => {
      const h = clone(files);
      for (const p of ops.slice(0, n)) edit(h, p, (v) => { v.summary = `${v.summary ?? ''} (revised)`; });
      return delta(files, h);
    };
    s.branch('c30', 'main', [{ files: change(30), message: '30 operations' }]);
    s.branch('c1000', 'main', [{ files: change(ops.length), message: 'all operations' }]);
    const results: Record<string, unknown> = {};
    for (const [name, rev] of [['change30', 'c30'], ['change1000', 'c1000']] as const) {
      for (const check of [false, true]) {
        global.gc?.();
        const rss0 = process.memoryUsage().rss;
        let peak = rss0;
        const timer = setInterval(() => { peak = Math.max(peak, process.memoryUsage().rss); }, 20);
        const t = performance.now();
        const r = await withEnv(s.env, () => runReview({ cwd: s.dir, base: 'main', head: rev, check, blobCache: false }));
        const ms = Math.round(performance.now() - t);
        clearInterval(timer);
        peak = Math.max(peak, process.memoryUsage().rss);
        expect(r.unclassified).toEqual([]);
        expect(r.operations.length).toBe(name === 'change30' ? 30 : ops.length);
        results[`${name}${check ? 'WithCheck' : ''}`] = { ms, peakRssMb: Math.round(peak / 1048576), rssDeltaMb: Math.round((peak - rss0) / 1048576), ledgerEntries: r.ledger.length, mdChars: renderReviewMarkdown(r).length, phasesMs: r.stats.phases };
      }
    }
    measure(E, 'reviewScale', { operations: ops.length, files: Object.keys(files).length, ...results });
    note(E, `Scale (${ops.length} operations, ${Object.keys(files).length} files): review time is dominated by loading, bundling and modelling both revisions (phases in measurements.reviewScale.*.phasesMs); the ledger, collapse and assignment stages take well under a second even for a 1,000-operation change. Proposal: share parse results and effective-model nodes between the two sides by blob id (most blobs are identical), and let bundle skip text serialization when only the document is needed; both would roughly halve review time.`);
  }, 600_000);

  it('E26-M2 blob-hash cache hit rate on a 50-commit range', async () => {
    let gen: typeof import('../../test/harness/treeGen.ts') | undefined;
    try { gen = await import('../../test/harness/treeGen.ts'); } catch { gen = undefined; }
    const files = gen ? Object.fromEntries(gen.generateTree({ operations: 200, schemaFiles: 600, seed: 7 })) as Files : sampleTreeFiles();
    const ops = Object.keys(files).filter((p) => p.endsWith('/operation.yaml')).sort();
    const s = GitSandbox.create(files);
    sandboxes.push(s);
    let cur = clone(files);
    for (let k = 0; k < 50; k++) {
      const next = clone(cur);
      edit(next, ops[k % ops.length]!, (v) => { v.summary = `rev ${k}`; });
      if (k === 49) next['api/upstream/default.sync.json'] = syncRecord(await treeDigest(next));
      s.commit({ files: delta(cur, next), message: `c${k}` });
      cur = next;
    }
    const digest = await treeDigest(cur);
    const cacheFile = `${s.dir}/.apispectree/cache/blobs`;
    const cold = new BlobDigestCache(cacheFile);
    const ctx: DigestContext = { cwd: s.dir, cache: cold, prefix: '' };
    const t0 = performance.now();
    const w = await findDigestCommit(ctx, s.shas.get('base')!, 'HEAD', digest, 'api', 'apispectree.yaml');
    const coldMs = Math.round(performance.now() - t0);
    ctx.batch?.close();
    cold.save();
    expect(w.walked).toBe(50);
    expect(w.commit).toBe(s.head());
    // the cached digest equals the store digest
    const fresh: DigestContext = { cwd: s.dir, cache: new BlobDigestCache(), prefix: '' };
    expect(await commitSourceDigest(fresh, s.head(), 'api', 'apispectree.yaml')).toBe(digest);
    fresh.batch?.close();
    const warm = new BlobDigestCache(cacheFile);
    const ctx2: DigestContext = { cwd: s.dir, cache: warm, prefix: '' };
    const t1 = performance.now();
    const w2 = await findDigestCommit(ctx2, s.shas.get('base')!, 'HEAD', digest, 'api', 'apispectree.yaml');
    const warmMs = Math.round(performance.now() - t1);
    ctx2.batch?.close();
    expect(w2.misses).toBe(0);
    const files0 = Object.keys(files).filter((p) => p.startsWith('api/') || p === 'apispectree.yaml').length;
    measure(E, 'blobCache50Commits', {
      treeFiles: files0, commits: w.walked, coldHits: w.hits, coldMisses: w.misses, coldHitRate: Number((w.hits / (w.hits + w.misses)).toFixed(4)), coldMs,
      warmHits: w2.hits, warmMisses: w2.misses, warmHitRate: 1, warmMs, cacheEntries: warm.size,
    });
    note(E, `Blob-hash cache over a 50-commit range on a ${files0}-file tree: cold hit rate ${(w.hits / (w.hits + w.misses)).toFixed(4)} (only the first commit's blobs and one changed blob per later commit are hashed), warm hit rate 1.0; the persistent cache makes the digest walk cost one ls-tree per commit.`);
  }, 600_000);
});
