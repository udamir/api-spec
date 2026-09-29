/**
 * E-25 — Sync merge, sync state and recovery (POC-E25; HLD §3.3, §6.8, DD §6.13.8–§6.13.12, P-10, P-15;
 * M-62–M-66). Track D3. Scenarios run in temporary git repositories with the base store stub.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FsStore, sourceDigest } from '../../src/store/store.ts';
import { mergeResolve, mergeStatus, abortState } from '../../src/merge/resolve.ts';
import { syncStatePath, detectSyncRecordDivergence, readSyncState } from '../../src/split/sync/index.ts';
import { validateSyncState } from '../../src/split/syncRecord.ts';
import { findConflictMarkers } from '../../src/yaml/parse.ts';
import { makeRepo, closeStubs, local, INPUT, RECORD, type Repo } from '../E-24/harness.ts';
import { upstreamDoc, yamlOf, type Doc } from '../E-24/fixture.ts';
import { measure, note } from '../lib.ts';
import { parse as parseYaml } from 'yaml';

const E = 'E-25';
const T = 120_000;
const repos: Repo[] = [];
afterAll(async () => { for (const r of repos) await r.close(); await closeStubs(); });
async function repo(doc: Doc = upstreamDoc(), o: Parameters<typeof makeRepo>[1] = {}): Promise<Repo> { const r = await makeRepo(doc, o); repos.push(r); return r; }
const gitDir = (rp: Repo) => rp.sb.gitDir();
const withNote = (n: number) => { const d = upstreamDoc(); d.components.schemas.Order.properties.note.maxLength = n; return d; };
const treeDigest = async (rp: Repo) => `sha256:${await sourceDigest(new FsStore(rp.sb.dir), 'api', 'apispectree.yaml')}`;

/** TC-02 setup: the tree changed maxLength in one copy, upstream changed it differently. */
async function clashRepo(): Promise<Repo> {
  const rp = await repo();
  rp.edit(local('getOrder', 'GetOrderOrder'), (t) => t.replace('maxLength: 500', 'maxLength: 600'));
  rp.commit('tree edit');
  rp.setInput(withNote(1000));
  return rp;
}

describe('E-25 sync merge, state and recovery', () => {
  it('TC-E25-01 tree edited a description; upstream edited the same description: upstream wins; MG-011 lists the discarded edit', async () => {
    const rp = await repo();
    rp.edit(local('getOrder', 'GetOrderOrder'), (t) => t.replace('description: Free text note', 'description: Tree wording of the note'));
    rp.commit('tree doc edit');
    const d = upstreamDoc();
    d.components.schemas.Order.properties.note.description = 'Upstream wording';
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('synced');
    expect(r.conflicts).toEqual([]);
    for (const op of ['getOrder', 'listOrders', 'createOrder']) expect(rp.read(local(op, `${op[0]!.toUpperCase()}${op.slice(1)}Order`))).toContain('description: Upstream wording');
    const mg011 = r.findings.filter((f) => f.rule === 'MG-011');
    expect(mg011).toHaveLength(1);
    expect(mg011[0]!.location.file).toBe(local('getOrder', 'GetOrderOrder'));
    expect(mg011[0]!.actual).toBe('Tree wording of the note');
    expect(mg011[0]!.expected).toBe('Upstream wording');
    expect(r.gate?.ok).toBe(true);
  }, T);

  let tc02: { rp: Repo; ids: string[]; baseBefore: string } | undefined;
  it('TC-E25-02 tree changed maxLength; upstream changed it differently: SP-002 with MG-001; markers in the file; record unchanged', async () => {
    const rp = await clashRepo();
    const baseBefore = rp.record().base!.sha256;
    const recBefore = rp.read(RECORD);
    const r = await rp.sync();
    expect(r.exitCode).toBe(7);
    expect(r.status).toBe('conflicts');
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({ rule: 'SP-002', mg: 'MG-001', file: local('getOrder', 'GetOrderOrder'), identityPath: 'properties/note/maxLength' });
    expect(r.findings.some((f) => f.rule === 'SP-002' && f.level === 'E')).toBe(true);
    const text = rp.read(local('getOrder', 'GetOrderOrder'));
    expect(findConflictMarkers(text).length).toBeGreaterThan(0);
    expect(text).toContain('<<<<<<< current');
    expect(text).toContain('>>>>>>> incoming');
    expect(rp.read(local('listOrders', 'ListOrdersOrder'))).toContain('maxLength: 1000'); // the rest of the sync is applied
    expect(rp.read(RECORD)).toBe(recBefore);
    note(E, 'Sync gate (DD §6.13.9) implemented on diffModels: every edit m(O)→m(R) must be an edit of Δ = m(B)→m(T) (same identity path and value), every edit of Δ must hold in m(R), except at identity paths where R with conflicts at `current` differs from R with conflicts at `incoming`; plus m(T) = m(T0) except schema names and operationId (pinning must not change the upstream model).');
    const st = readSyncState(gitDir(rp))!;
    expect(st.state.key).toBe(`sync:default:${r.newBase!.sha256}`);
    expect(validateSyncState(st.state)).toEqual([]);
    expect(st.state.pendingRecord?.base?.sha256).toBe(r.newBase!.sha256);
    expect(await rp.store.get({ path: r.newBase!.path, sha256: r.newBase!.sha256 })).toBeInstanceOf(Uint8Array); // uploaded at start
    tc02 = { rp, ids: r.conflicts.map((c) => c.id), baseBefore };
    note(E, 'Sync state: the schema of Appendix B.2 has no place for the three inputs of each conflicted file or the pre-sync texts (root additionalProperties: false), which `merge resolve` and a restart need; the POC keeps them in a sidecar `<git-dir>/apispectree/sync-sides.json`. Proposal: add `files` to the sync state schema. Its `validTakes` enum also lacks `both` (MG-007), so `both` is not offered for sync conflicts.');
    note(E, 'Conflict IDs are the merge engine\'s: first 12 hex of sha256(MG rule, path, identity path); the state keeps rule SP-002 and the MG rule in `mg`.');
  }, T);

  it('TC-E25-04 leave TC-02 open and re-run sync: restarts from the same inputs; same conflict IDs', async () => {
    const { rp, ids } = tc02!;
    const r = await rp.sync();
    expect(r.exitCode).toBe(7);
    expect(r.conflicts.map((c) => c.id)).toEqual(ids);
    const text = rp.read(local('getOrder', 'GetOrderOrder'));
    expect(text.match(/^<<<<<<< /gm)).toHaveLength(1);
    expect(rp.read(RECORD)).toContain(tc02!.baseBefore);
  }, T);

  it('TC-E25-03 resolve TC-02 via merge resolve from the sync state: resolved; record written with new base and post-sync digest', async () => {
    const { rp, ids } = tc02!;
    const st = await rp.env(() => mergeStatus(rp.sb.dir));
    expect(st.exitCode).toBe(7);
    expect(st.open.map((c) => c.id)).toEqual(ids);
    const res = await rp.env(() => mergeResolve(rp.sb.dir, ids[0]!, { take: 'incoming' }));
    expect(res.exitCode).toBe(0);
    expect(res.resolved).toEqual(ids);
    const text = rp.read(local('getOrder', 'GetOrderOrder'));
    expect(findConflictMarkers(text)).toEqual([]);
    expect(text).toContain('maxLength: 1000');
    const rec = rp.record();
    expect(rec.base!.sha256).not.toBe(tc02!.baseBefore);
    expect(rec.postSyncTreeDigest).toBe(await treeDigest(rp));
    note(E, 'First sync with a different input: the POC uploads the base when sync starts (content-addressed, harmless) instead of after the last SP-005, so that `merge resolve` does not need store access to complete the record. SP-005 differences are computed per file on identity paths after pinning the input into the tree layout; whole added or removed files are file-level conflicts.');
    expect(rec.lastUpstreamChange?.summary).toBeDefined();
    expect(existsSync(syncStatePath(gitDir(rp)))).toBe(false);
  }, T);

  it('TC-E25-05 merge --abort-state: sync state removed', async () => {
    const rp = await clashRepo();
    const r = await rp.sync();
    expect(r.exitCode).toBe(7);
    expect(existsSync(syncStatePath(gitDir(rp)))).toBe(true);
    expect(await rp.env(() => abortState(rp.sb.dir))).toBe(true);
    expect(existsSync(syncStatePath(gitDir(rp)))).toBe(false);
    rp.sb.git(['checkout', '--', 'api']); // `git checkout -- <tree>` discards the partial result
    expect(rp.read(local('getOrder', 'GetOrderOrder'))).toContain('maxLength: 600');
  }, T);

  it('TC-E25-06 upstream removed an unchanged entity (removed) and an edited entity (MG-002)', async () => {
    const rp = await repo();
    rp.edit('api/operations/deleteOrder/operation.yaml', (t) => t.replace('summary: Delete an order', 'summary: Delete an order (soft delete)'));
    rp.commit('tree edit on deleteOrder');
    const d = upstreamDoc();
    delete d.components.schemas.AuditRecord;
    delete d.paths['/orders/{id}'].delete;
    delete d.components.schemas.Problem;
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.files.removed).toContain('api/exports/AuditRecord.yaml');
    expect(rp.exists('api/exports/AuditRecord.yaml')).toBe(false);
    const c = r.conflicts.find((x) => x.mg === 'MG-002')!;
    expect(c).toMatchObject({ rule: 'SP-002', file: 'api/operations/deleteOrder/operation.yaml', identityPath: '', detail: 'removed-upstream' });
    expect(rp.exists('api/operations/deleteOrder/operation.yaml')).toBe(true);
    expect(rp.exists(local('deleteOrder', 'Problem'))).toBe(true); // kept with its edited operation
    const res = await rp.env(() => mergeResolve(rp.sb.dir, c.id, { take: 'incoming' }));
    expect(res.exitCode).toBe(0);
    expect(rp.exists('api/operations/deleteOrder/operation.yaml')).toBe(false);
    expect(rp.exists(local('deleteOrder', 'Problem'))).toBe(false); // the conflict covers the whole folder
    note(E, 'TC-E25-06: an operation removed upstream is removed as a whole only when every file of its folder equals the base; otherwise one MG-002 is reported on operation.yaml with the unchanged files of the folder as `related`, the folder is kept, and --take incoming removes the whole folder (HLD says "entity"; the POC treats the operation folder as the entity).');
  }, T);

  it('TC-E25-07 identical clash in 3 copies: one conflict group', async () => {
    const rp = await repo();
    for (const op of ['getOrder', 'listOrders', 'createOrder']) rp.edit(local(op, `${op[0]!.toUpperCase()}${op.slice(1)}Order`), (t) => t.replace('maxLength: 500', 'maxLength: 600'));
    rp.commit('tree edit in every copy');
    rp.setInput(withNote(1000));
    const r = await rp.sync();
    expect(r.conflicts).toHaveLength(3);
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]!.members.sort()).toEqual(r.conflicts.map((c) => c.id).sort());
    const res = await rp.env(() => mergeResolve(rp.sb.dir, r.groups[0]!.id, { take: 'current' }));
    expect(res.exitCode).toBe(0);
    expect(res.resolved).toHaveLength(3);
    for (const op of ['getOrder', 'listOrders', 'createOrder']) expect(rp.read(local(op, `${op[0]!.toUpperCase()}${op.slice(1)}Order`))).toContain('maxLength: 600');
    expect(rp.record().postSyncTreeDigest).toBe(await treeDigest(rp));
  }, T);

  it('TC-E25-08 first sync with recorded digest: base uploaded; record written; tree unchanged', async () => {
    const rp = await repo(upstreamDoc(), { plainOnly: true });
    const before = await treeDigest(rp);
    const r = await rp.sync();
    expect(r.status).toBe('first-sync-recorded');
    expect(r.newBase?.created).toBe(true);
    const rec = rp.record();
    expect(rec.base?.sha256).toBe(r.newBase!.sha256);
    expect(rec.postSyncTreeDigest).toBe(before);
    expect(await treeDigest(rp)).toBe(before);
    expect(rp.sb.git(['status', '--porcelain']).stdout.trim()).toBe(`M ${RECORD}`);
    note(E, 'Plain split (Track A3 splitPlanner) does not write upstream/<source>.sync.json (DD §6.13.1 step 11); the POC provides plainSplitRecord(). The input digest is sha256 of the entry file\'s raw bytes; multi-file inputs need a digest over the input snapshot.');
  }, T);

  it('TC-E25-09 first sync with a different input, including an upstream addition after split: SP-005 per difference; addition not treated as a tree deletion', async () => {
    const rp = await repo(upstreamDoc(), { plainOnly: true });
    rp.edit(local('getOrder', 'GetOrderCustomer'), (t) => t.replace('description: Full name', 'description: Customer full name'));
    rp.commit('tree edit');
    const d = withNote(700);
    d.paths['/orders/{id}/cancel'] = { post: { operationId: 'cancelOrder', summary: 'Cancel', responses: { '204': { description: 'Cancelled' } } } };
    rp.setInput(d);
    const r = await rp.sync();
    expect(r.status).toBe('first-sync-conflicts');
    expect(r.exitCode).toBe(7);
    expect(r.conflicts.every((c) => c.rule === 'SP-005')).toBe(true);
    const added = r.conflicts.find((c) => c.file === 'api/operations/cancelOrder/operation.yaml')!;
    expect(added).toMatchObject({ identityPath: '', values: { incoming: expect.anything() } });
    expect(added.values!.current).toBeUndefined();
    expect(r.conflicts.filter((c) => c.identityPath === 'properties/note/maxLength')).toHaveLength(3);
    expect(r.conflicts.find((c) => c.file === local('getOrder', 'GetOrderCustomer'))?.identityPath).toBe('properties/name/description');
    expect(rp.exists('api/operations/cancelOrder')).toBe(false); // nothing applied yet
    expect(rp.record().base).toBeUndefined();
    // resolve: apply upstream additions and changes, keep the tree edit
    for (const c of r.conflicts) {
      const take = c.file === local('getOrder', 'GetOrderCustomer') ? 'current' : 'incoming';
      const res = await rp.env(() => mergeResolve(rp.sb.dir, c.id, { take }));
      expect([0, 7]).toContain(res.exitCode);
    }
    expect(rp.exists('api/operations/cancelOrder/operation.yaml')).toBe(true);
    expect(rp.read(local('listOrders', 'ListOrdersOrder'))).toContain('maxLength: 700');
    expect(rp.read(local('getOrder', 'GetOrderCustomer'))).toContain('Customer full name');
    const rec = rp.record();
    expect(rec.base?.sha256).toBe(r.newBase!.sha256);
    expect(rec.postSyncTreeDigest).toBe(await treeDigest(rp));
  }, T);

  it('TC-E25-10 recorded profile differs from the running profile: stop, ask for --rebaseline', async () => {
    const rp = await repo();
    rp.write({ [RECORD]: JSON.stringify({ ...rp.record(), splitProfile: 2 }, null, 2) + '\n' });
    rp.commit('record from another split profile');
    rp.setInput(withNote(900));
    const before = await treeDigest(rp);
    const r = await rp.sync();
    expect(r.exitCode).toBe(2);
    expect(r.stopped?.rule).toBe('split-profile');
    expect(r.message).toContain('--rebaseline');
    note(E, 'There is no rule ID for "recorded split profile differs"; the POC stops with exit 2 (configuration) and reason `split-profile`.');
    expect(await treeDigest(rp)).toBe(before);
  }, T);

  it('TC-E25-11 --rebaseline: separate result, preserve gate passes, edited entities reported; then normal sync', async () => {
    const rp = await repo(upstreamDoc(), {
      tree: (f) => {
        // an older profile placed OrderStatus and FieldError in shared/types/
        f['api/shared/types/OrderStatus.yaml'] = f['api/shared/enums/OrderStatus.yaml']!; delete f['api/shared/enums/OrderStatus.yaml'];
        f['api/shared/types/FieldError.yaml'] = f['api/shared/errors/FieldError.yaml']!; delete f['api/shared/errors/FieldError.yaml'];
        for (const k of Object.keys(f)) f[k] = f[k]!.replace(/enums\/OrderStatus\.yaml/g, 'types/OrderStatus.yaml');
        f['api/shared/errors/ValidationError.yaml'] = f['api/shared/errors/ValidationError.yaml']!.replace('./FieldError.yaml', '../types/FieldError.yaml');
      },
    });
    // the tree edited FieldError after the (old-profile) sync; the record is from profile 2
    rp.edit('api/shared/types/FieldError.yaml', (t) => t.replace('type: object\n', 'description: One invalid field\ntype: object\n'));
    rp.write({ [RECORD]: JSON.stringify({ ...rp.record(), splitProfile: 2 }, null, 2) + '\n' });
    rp.commit('old profile tree');
    const r = await rp.sync({ rebaseline: true });
    expect(r.status).toBe('rebaselined');
    expect(r.rebaseline!.gate.ok).toBe(true);
    expect(r.rebaseline!.gate.mode).toBe('preserve');
    expect(r.rebaseline!.moved).toEqual([{ from: 'api/shared/types/OrderStatus.yaml', to: 'api/shared/enums/OrderStatus.yaml' }]);
    expect(r.rebaseline!.edited).toEqual(['api/shared/types/FieldError.yaml']);
    expect(r.findings.some((f) => f.message.template === 'rebaseline-edited')).toBe(true);
    expect(rp.exists('api/shared/enums/OrderStatus.yaml')).toBe(true);
    expect(rp.read('api/operations/listOrders/operation.yaml')).toContain('../../shared/enums/OrderStatus.yaml');
    expect(rp.record().splitProfile).toBe(1);
    rp.commit('rebaseline (no API change)');
    // then the normal sync
    rp.setInput(withNote(900));
    const s = await rp.sync();
    expect(s.status).toBe('synced');
    expect(rp.read(local('getOrder', 'GetOrderOrder'))).toContain('maxLength: 900');
    expect(rp.exists('api/shared/types/FieldError.yaml')).toBe(true);
    note(E, 'TC-E25-11 (P-10): --rebaseline writes only the re-baseline (moved unedited files, preserve gate, record profile updated); the agent commits it and runs the normal sync separately, so the two results are separate commits.');
  }, T);

  it('TC-E25-12 lost base: exit 3; --base-file with matching raw digest accepted; non-matching refused', async () => {
    const rp = await repo();
    const v1 = rp.read(INPUT);
    rp.write({ 'contracts/release-1.0.0.yaml': v1, 'contracts/other.yaml': yamlOf(withNote(123)) });
    for (const k of [...rp.stub.files.keys()]) rp.stub.files.delete(k); // retention violated
    rp.setInput(withNote(900));
    const lost = await rp.sync();
    expect(lost.exitCode).toBe(3);
    expect(lost.message).toContain(rp.record().base!.path);
    const wrong = await rp.sync({ baseFile: 'contracts/other.yaml' });
    expect(wrong.exitCode).toBe(3);
    expect(wrong.message).toContain('does not match the recorded input digest');
    const ok = await rp.sync({ baseFile: 'contracts/release-1.0.0.yaml' });
    expect(ok.status).toBe('synced');
    expect(rp.read(local('getOrder', 'GetOrderOrder'))).toContain('maxLength: 900');
    expect(rp.stub.files.size).toBeGreaterThanOrEqual(2); // re-derived old base and the new base uploaded
  }, T);

  it('TC-E25-13 two branches synced from different inputs, merged: MG-012 with both origins and info.version values', async () => {
    const rp = await repo();
    const main = rp.sb.head();
    rp.sb.git(['checkout', '-q', '-b', 'a']);
    const va = withNote(700); va.info.version = '2.0.0';
    rp.setInput(va);
    expect((await rp.sync()).status).toBe('synced');
    rp.commit('sync 2.0.0');
    rp.sb.git(['checkout', '-q', '-b', 'b', main]);
    const vb = withNote(800); vb.info.version = '3.0.0';
    rp.write({ 'contracts/next.yaml': yamlOf(vb) });
    expect((await rp.sync({ input: 'contracts/next.yaml' })).status).toBe('synced');
    rp.commit('sync 3.0.0');
    rp.sb.git(['checkout', '-q', 'a']);
    rp.sb.git(['merge', '--no-edit', 'b'], { allowFail: true });
    const d = await rp.env(() => detectSyncRecordDivergence(rp.sb.dir));
    expect(d.conflicts).toHaveLength(1);
    const c = d.conflicts[0]!;
    expect(c.rule).toBe('MG-012');
    expect(c.current).toMatchObject({ origin: INPUT, infoVersion: '2.0.0' });
    expect(c.incoming).toMatchObject({ origin: 'contracts/next.yaml', infoVersion: '3.0.0' });
    expect(c.choices.map((x) => x.then)).toEqual(['apicli split --sync contracts/next.yaml', `apicli split --sync ${INPUT}`]);
    expect(d.findings[0]!.rule).toBe('MG-012');
    expect(d.findings[0]!.message.text).toContain('2.0.0');
    note(E, 'TC-E25-13 (P-15): MG-012 is detected by detectSyncRecordDivergence(cwd) from both parents\' records and root openapi.yaml (info.version); Track B\'s runMerge does not call it yet.');
  }, T);

  it('TC-E25-14 two branches with the same base, different post-sync digests: either record kept; review marks upstream unverified (checked in E-26)', async () => {
    const rp = await repo();
    const main = rp.sb.head();
    rp.sb.git(['checkout', '-q', '-b', 'a']);
    rp.setInput(withNote(700));
    await rp.sync();
    rp.commit('sync on a');
    rp.sb.git(['checkout', '-q', '-b', 'b', main]);
    rp.edit(local('getOrder', 'GetOrderCustomer'), (t) => t.replace('description: Full name', 'description: Name of the customer'));
    rp.commit('tree edit on b');
    rp.setInput(withNote(700));
    await rp.sync();
    rp.commit('sync on b');
    rp.sb.git(['checkout', '-q', 'a']);
    rp.sb.git(['merge', '--no-edit', 'b'], { allowFail: true });
    const d = await rp.env(() => detectSyncRecordDivergence(rp.sb.dir));
    expect(d.conflicts).toEqual([]);
    expect(d.sameBase).toEqual([{ file: RECORD, differs: ['postSyncTreeDigest'] }]);
  }, T);

  it('TC-E25-15 injected unplanned change during sync: sync gate fails', async () => {
    const rp = await repo();
    rp.setInput(withNote(900));
    const before = await treeDigest(rp);
    const recBefore = rp.read(RECORD);
    const r = await rp.sync({ inject: (w) => { w.set(local('getOrder', 'GetOrderCustomer'), readFileSync(join(rp.sb.dir, local('getOrder', 'GetOrderCustomer')), 'utf8').replace('format: email', 'format: uri')); } });
    expect(r.exitCode).toBe(1);
    expect(r.stopped?.rule).toBe('gate');
    expect(r.gate!.ok).toBe(false);
    expect(r.gate!.differences.some((x) => x.kind === 'unplanned-change' && /email\/format|format/.test(x.identityPath))).toBe(true);
    expect(await treeDigest(rp)).toBe(before);
    expect(rp.read(RECORD)).toBe(recBefore);
  }, T);

  it('TC-E25-16 --dry-run --verify-record after a clean sync: reproduces the recorded digest', async () => {
    const rp = await repo();
    rp.edit(local('getOrder', 'GetOrderCustomer'), (t) => t.replace('description: Full name', 'description: Name of the customer'));
    rp.commit('tree edit');
    rp.setInput(withNote(900));
    const s = await rp.sync();
    expect(s.status).toBe('synced');
    rp.commit('sync');
    const t0 = performance.now();
    const v = await rp.sync({ dryRun: true, verifyRecord: true });
    measure(E, 'verifyRecordMs', Math.round(performance.now() - t0));
    expect(v.status).toBe('verified');
    expect(v.verify!.ok).toBe(true);
    expect(v.verify!.actual).toBe(rp.record().postSyncTreeDigest);
    note(E, '--verify-record finds the sync commit from the record history (the oldest commit of the newest run with the current base), re-runs the sync in memory from its parent tree, the previous record\'s base and the given input (digest-checked), and compares the source digest. It verifies the sync, not later amendments; review detects those (E-26).');
    // an amended sync result no longer reproduces the digest
    rp.edit(local('getOrder', 'GetOrderOrder'), (t) => t.replace('maxLength: 900', 'maxLength: 901'));
    rp.sb.git(['commit', '-q', '-a', '--amend', '--no-edit']);
    const v2 = await rp.sync({ dryRun: true, verifyRecord: true });
    expect(v2.verify!.ok).toBe(true); // the record still describes the sync itself; review finds no commit with that digest (E-26)
    const tree = await treeDigest(rp);
    expect(tree).not.toBe(rp.record().postSyncTreeDigest);
    void parseYaml; void writeFileSync;
  }, T);
});
