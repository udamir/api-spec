import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GitSandbox, withEnv, type FileMap, type ScenarioCommit } from '../../test/harness/gitSandbox.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { initRepoFiles } from '../../src/vcs/install.ts';
import { fileKindFromPath } from '../../src/merge/kind.ts';
import { runMerge, type MergeRunResult } from '../../src/merge/tree.ts';
import { classifyConflictSides } from '../../src/merge/classify.ts';
import { mergeResolve, mergeStatus, abortState } from '../../src/merge/resolve.ts';
import { mergeReportMarkdown, mergeReportJson } from '../../src/merge/report.ts';
import { clone } from '../../src/util/canon.ts';
import { note, tempDir, rmDir } from '../lib.ts';

let driver = '';
const sandboxes: GitSandbox[] = [];
const tmp: string[] = [];
beforeAll(async () => { driver = await (await import('../../build.mjs')).buildMergeDriver(); });
afterAll(() => {
  for (const s of sandboxes) s.cleanup();
  for (const d of tmp) rmDir(d);
  note('E-21', 'Post-merge check uses Track C runCheck (engine none) through a dynamic import, with a fallback to tree findings plus RF-002 from graph errors; parents are checked in full (the closure optimisation of DD §6.14.9 step 5 is not needed at POC scale).');
  note('E-21', 'MG-004/MG-005/MG-010 conflicts carry the underlying rule and are resolved by editing the tree and `merge resolve <id> --done` (Appendix C lists take-based resolutions for MG-004; implementing "restore target" needs the relocation planner and is left for the product).');
  note('E-21', 'Safe fixes after merge (DD §6.14.9 step 6: fix --only NM-*,TR-003,TR-006,SC-011) are not run in the POC; the driver already writes canonical files, so NM findings do not arise from merged files.');
  note('E-21', 'Unpaired rename detection (git similarity < 50 %) pairs a deleted and an added file of the same kind with sim >= 0.6; replay merges the other side\'s edits of the old file onto the renamed file with the engine (base = old base file) and records MG-011 rename-replayed.');
  note('E-21', 'P-12 confirmed: without mapping parent paths through the other side\'s renames, the TC-E21-09 finding (introduced by current in a file incoming renamed) would be reported as MG-010.');
});

const F = sampleTreeFiles();
const P = {
  statusEvent: 'api/operations/v1CreateOrder/schemas/V1CreateOrderStatusEvent.yaml',
  createOp: 'api/operations/v1CreateOrder/operation.yaml',
  getOp: 'api/operations/v1GetOrder/operation.yaml',
  listOp: 'api/operations/v1ListOrders/operation.yaml',
  item: 'api/operations/v1ListOrders/schemas/V1ListOrdersResponseItem.yaml',
  listResp: 'api/operations/v1ListOrders/schemas/V1ListOrdersResponse.yaml',
  getResp: 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml',
  custCreate: 'api/operations/v1CreateOrder/schemas/V1CreateOrderCustomer.yaml',
  custGet: 'api/operations/v1GetOrder/schemas/V1GetOrderCustomer.yaml',
  custList: 'api/operations/v1ListOrders/schemas/V1ListOrdersCustomer.yaml',
  legacy: 'api/exports/LegacyAuditRecord.yaml',
};

/** Canonical edit of a tree file (header links kept). */
function edit(files: Record<string, string>, p: string, fn: (v: any) => any, linksFn?: (l: { kind: any; target: string }[]) => { kind: any; target: string }[]): string {
  const parsed = parseYaml(files[p]!);
  const v = fn(clone(toValue(parsed)));
  const links = parsed.header.links.map((l) => ({ kind: l.kind, target: l.target }));
  return serializeValue(v, rootContextForKind(fileKindFromPath(p)), { links: linksFn ? linksFn(links) : links });
}
const ser = (p: string, v: unknown) => serializeValue(v, rootContextForKind(fileKindFromPath(p)));

async function repo(): Promise<GitSandbox> {
  const s = GitSandbox.create(F);
  sandboxes.push(s);
  initRepoFiles(s.dir, { root: 'api' });
  s.git(['add', '-A']);
  s.commit({ message: 'init' });
  await s.install({ driverPath: driver });
  return s;
}
/** Merge `other` into `feat`; a clean merge is left uncommitted (apicli merge runs before the commit, HLD §6.4). */
async function mergeCase(cur: ScenarioCommit[], inc: ScenarioCommit[]): Promise<{ s: GitSandbox; code: number }> {
  const s = await repo();
  s.branch('feat', 'main', cur);
  s.branch('other', 'main', inc);
  s.checkout('feat');
  const r = await s.run({ op: 'merge', branch: 'other', noCommit: true, noFf: true });
  return { s, code: r.code };
}
const merge = (s: GitSandbox, o = {}) => withEnv(s.env, () => runMerge(s.dir, o)) as Promise<MergeRunResult>;
const resolve = (s: GitSandbox, id: string, o: Parameters<typeof mergeResolve>[2]) => withEnv(s.env, () => mergeResolve(s.dir, id, o));
const rules = (r: MergeRunResult) => r.conflicts.filter((c) => c.state === 'open').map((c) => c.rule).sort();
const val = (s: GitSandbox, p: string) => toValue(parseYaml(s.read(p))) as any;

/** Commit files that remove the status event schema and its only reference. */
const deleteStatusEvent: FileMap = { [P.statusEvent]: null, [P.createOp]: edit(F, P.createOp, (v) => { delete v.callbacks; return v; }) };

describe('E-21 tree-level merge, conflict groups and resolution', () => {
  it('TC-E21-01 modify/delete: deleting side removed all references, other side changed documentation only: deletion wins, MG-011', async () => {
    const { s, code } = await mergeCase([{ files: deleteStatusEvent }], [{ files: { [P.statusEvent]: edit(F, P.statusEvent, (v) => ({ ...v, description: 'Status change event.' })) } }]);
    expect(code).toBe(1);
    expect(s.unmerged()).toEqual([P.statusEvent]);
    const r = await merge(s);
    expect(r.exitCode).toBe(0);
    expect(rules(r)).toEqual([]);
    expect(r.events.find((e) => e.detail?.startsWith('deletion-wins'))!.rule).toBe('MG-011');
    expect(s.exists(P.statusEvent)).toBe(false);
    expect(s.unmerged()).toEqual([]);
  });

  it('TC-E21-02 modify/delete otherwise: MG-002 at file level', async () => {
    const { s } = await mergeCase([{ files: deleteStatusEvent }], [{ files: { [P.statusEvent]: edit(F, P.statusEvent, (v) => { v.required = ['id']; return v; }) } }]);
    const r = await merge(s);
    const c = r.conflicts.find((x) => x.rule === 'MG-002')!;
    expect(c.file).toBe(P.statusEvent);
    expect(c.identityPath).toBe('');
    expect(r.exitCode).toBe(7);
    expect(s.exists(P.statusEvent)).toBe(true); // the modified version stays in the working tree
  });

  const ITEM2 = 'api/operations/v1ListOrders/schemas/V1ListOrdersItem.yaml';
  const SUMMARY = 'api/operations/v1ListOrders/schemas/V1ListOrdersSummary.yaml';

  it('TC-E21-03 rename/edit paired by git: edit applied to the renamed file; references to the old name added by the other side rewritten', async () => {
    const cur: ScenarioCommit = { renames: [[P.item, ITEM2]], files: { [P.listResp]: edit(F, P.listResp, (v) => { v.properties.items.items.$ref = './V1ListOrdersItem.yaml'; return v; }) } };
    const inc: ScenarioCommit = { files: {
      [P.item]: edit(F, P.item, (v) => { v.properties.createdAt = { type: 'string', format: 'date-time' }; return v; }),
      [SUMMARY]: ser(SUMMARY, { type: 'object', properties: { last: { $ref: './V1ListOrdersResponseItem.yaml' } } }),
    } };
    const { s, code } = await mergeCase([cur], [inc]);
    expect(code).toBe(0);
    expect(val(s, ITEM2).properties.createdAt).toEqual({ type: 'string', format: 'date-time' });
    const r = await merge(s);
    expect(r.renames.current).toContainEqual([P.item, ITEM2]);
    expect(val(s, SUMMARY).properties.last.$ref).toBe('./V1ListOrdersItem.yaml');
    expect(r.events.some((e) => e.file === SUMMARY && e.detail?.startsWith('references-rewritten'))).toBe(true);
    expect(r.exitCode).toBe(0);
  });

  it('TC-E21-04 rename/edit with a heavy edit (git does not pair): recognised by identity and similarity; edits replayed; MG-011', async () => {
    const long = (k: number, tag: string) => `${tag} description of field ${k}: ${'lorem ipsum dolor sit amet consectetur adipiscing elit '.repeat(7)}`;
    const HEAVY = 'api/operations/v1GetOrder/schemas/V1GetOrderAudit.yaml';
    const HEAVY2 = 'api/operations/v1GetOrder/schemas/V1GetOrderHistory.yaml';
    const props = (tag: (k: number) => string) => Object.fromEntries(Array.from({ length: 10 }, (_, k) => [`f${k}`, { type: 'string', format: 'uuid', minLength: 1, maxLength: 36, pattern: '^[a-z]+$', description: tag(k) }]));
    const baseV = { type: 'object', properties: props((k) => long(k, 'Base')) };
    const s = GitSandbox.create({ ...F, [HEAVY]: ser(HEAVY, baseV), [P.getResp]: edit(F, P.getResp, (v) => { v.properties.audit = { $ref: './V1GetOrderAudit.yaml' }; return v; }) });
    sandboxes.push(s);
    initRepoFiles(s.dir, { root: 'api' });
    s.git(['add', '-A']);
    s.commit({ message: 'init' });
    await s.install({ driverPath: driver });
    const curV = { type: 'object', properties: props((k) => (k < 7 ? long(k, 'Rewritten') : long(k, 'Base'))) };
    s.branch('feat', 'main', [{ files: { [HEAVY]: null, [HEAVY2]: ser(HEAVY2, curV), [P.getResp]: s.read(P.getResp).replace('./V1GetOrderAudit.yaml', './V1GetOrderHistory.yaml') } }]);
    const incV = clone(baseV) as any; incV.properties.f9.maxLength = 64;
    s.branch('other', 'main', [{ files: { [HEAVY]: ser(HEAVY, incV) } }]);
    // git itself does not pair the rename
    expect(s.git(['diff', '--find-renames', '--name-status', 'main', 'feat']).stdout).toMatch(/^D\s+.*V1GetOrderAudit\.yaml$/m);
    s.checkout('feat');
    expect((await s.run({ op: 'merge', branch: 'other' })).code).toBe(1);
    const r = await merge(s);
    expect(r.events.find((e) => e.detail?.startsWith('rename-replayed'))!.rule).toBe('MG-011');
    expect(val(s, HEAVY2).properties.f9.maxLength).toBe(64);
    expect(val(s, HEAVY2).properties.f0.description).toContain('Rewritten');
    expect(s.exists(HEAVY)).toBe(false);
    expect(r.exitCode).toBe(0);
  });

  it('TC-E21-05 rename/rename differently: MG-008', async () => {
    const A = 'api/operations/v1ListOrders/schemas/V1ListOrdersRow.yaml';
    const B = 'api/operations/v1ListOrders/schemas/V1ListOrdersEntry.yaml';
    const { s } = await mergeCase(
      [{ renames: [[P.item, A]], files: { [P.listResp]: F[P.listResp]!.replace('./V1ListOrdersResponseItem.yaml', './V1ListOrdersRow.yaml') } }],
      [{ renames: [[P.item, B]], files: { [P.listResp]: F[P.listResp]!.replace('./V1ListOrdersResponseItem.yaml', './V1ListOrdersEntry.yaml') } }],
    );
    const r = await merge(s);
    const c = r.conflicts.find((x) => x.rule === 'MG-008')!;
    expect(c.values).toEqual({ base: P.item, current: A, incoming: B });
    expect(r.exitCode).toBe(7);
  });

  it('TC-E21-06 file added to an operation folder renamed on the other side: placed in the new folder; links rewritten', async () => {
    const s = await repo();
    const files = sampleTreeFiles();
    // current renames operations/v1GetOrder → operations/v1FetchOrder (and updates the references it knows about)
    const renames: [string, string][] = Object.keys(files).filter((p) => p.startsWith('api/operations/v1GetOrder/')).map((p) => [p, p.replace('/v1GetOrder/', '/v1FetchOrder/')]);
    const upd: FileMap = {
      [P.custCreate]: edit(files, P.custCreate, (v) => v, (l) => l.map((x) => ({ ...x, target: x.target.replace('/v1GetOrder/', '/v1FetchOrder/') }))),
      [P.createOp]: edit(files, P.createOp, (v) => { v.responses['201'].links.GetOrder.operationId = 'v1FetchOrder'; return v; }),
    };
    s.branch('feat', 'main', [{ renames, files: upd }]);
    // incoming adds a schema to the old folder with a copy in another operation (related-schema link lines), and a link to the old operationId
    const NOTE = 'api/operations/v1GetOrder/schemas/V1GetOrderNote.yaml';
    const LNOTE = 'api/operations/v1ListOrders/schemas/V1ListOrdersNote.yaml';
    s.branch('other', 'main', [{ files: {
      [NOTE]: serializeValue({ type: 'string', maxLength: 200 }, 'Schema', { links: [{ kind: 'copy', target: '../../v1ListOrders/schemas/V1ListOrdersNote.yaml' }] }),
      [LNOTE]: serializeValue({ type: 'string', maxLength: 200 }, 'Schema', { links: [{ kind: 'copy-of', target: '../../v1GetOrder/schemas/V1GetOrderNote.yaml' }] }),
      [P.listResp]: edit(files, P.listResp, (v) => { v.properties.note = { $ref: './V1ListOrdersNote.yaml' }; return v; }),
      [P.listOp]: edit(files, P.listOp, (v) => { v.responses['200'].links = { First: { operationId: 'v1GetOrder' } }; return v; }),
    } }]);
    s.checkout('feat');
    const m = await s.run({ op: 'merge', branch: 'other', noCommit: true, noFf: true });
    expect(m.code, m.stdout + m.stderr).toBe(0);
    expect(s.exists('api/operations/v1FetchOrder/schemas/V1GetOrderNote.yaml')).toBe(true);
    const r = await merge(s);
    expect(parseYaml(s.read(LNOTE)).header.links.map((l) => `${l.kind} ${l.target}`)).toEqual(['copy-of ../../v1FetchOrder/schemas/V1GetOrderNote.yaml']);
    expect(val(s, P.listOp).responses['200'].links.First.operationId).toBe('v1FetchOrder');
    expect(r.conflicts.filter((c) => c.rule === 'MG-004')).toEqual([]);
    expect(r.exitCode, JSON.stringify(r.findings.filter((f) => f.level === 'E').map((f) => [f.rule, f.location.file, f.message.text]))).toBe(0);
  });

  it('TC-E21-07 clean text merge with a dangling reference: MG-004 (via the MG-010 path)', async () => {
    const { s, code } = await mergeCase([{ files: { [P.legacy]: null } }], [{ files: { [P.getResp]: edit(F, P.getResp, (v) => { v.properties.audit = { $ref: '../../../exports/LegacyAuditRecord.yaml' }; return v; }) } }]);
    expect(code).toBe(0);
    const r = await merge(s);
    const c = r.conflicts.find((x) => x.rule === 'MG-004')!;
    expect(c.underlying).toBe('RF-002');
    expect(c.file).toBe(P.getResp);
    expect(r.exitCode).toBe(7);
  });

  it('TC-E21-08 two new folders with the same route; the same model name in two folders: MG-005', async () => {
    const opA = 'api/operations/vReportA/operation.yaml';
    const opB = 'api/operations/vReportB/operation.yaml';
    const route = (p: string) => ser(p, { 'x-apispectree-route': 'GET /api/v1/report', responses: { '200': { description: 'ok' } } });
    const { s } = await mergeCase([{ files: { [opA]: route(opA) } }], [{ files: { [opB]: route(opB) } }]);
    const r = await merge(s);
    expect(r.conflicts.filter((c) => c.rule === 'MG-005').map((c) => c.underlying)).toContain('TR-010');
    const sA = 'api/operations/v1GetOrder/schemas/Money.yaml';
    const sB = 'api/operations/v1ListOrders/schemas/Money.yaml';
    const t = await mergeCase([{ files: { [sA]: ser(sA, { type: 'string' }) } }], [{ files: { [sB]: ser(sB, { type: 'number' }) } }]);
    const r2 = await merge(t.s);
    expect(r2.conflicts.filter((c) => c.rule === 'MG-005').map((c) => c.underlying)).toContain('TR-013');
  });

  it('TC-E21-09 finding introduced by current in a file incoming renamed: not reported as MG-010 (P-12)', async () => {
    const cur: ScenarioCommit = { files: { [P.item]: edit(F, P.item, (v) => { v.properties.ghost = { $ref: './V1ListOrdersGhost.yaml' }; return v; }) } };
    const inc: ScenarioCommit = { renames: [[P.item, ITEM2]], files: { [P.listResp]: edit(F, P.listResp, (v) => { v.properties.items.items.$ref = './V1ListOrdersItem.yaml'; return v; }) } };
    const { s, code } = await mergeCase([cur], [inc]);
    expect(code).toBe(0);
    const r = await merge(s);
    expect(r.findings.some((f) => f.rule === 'RF-002' && f.location.file === ITEM2)).toBe(true);
    expect(r.conflicts.filter((c) => ['MG-004', 'MG-010'].includes(c.rule))).toEqual([]);
    expect(r.exitCode).toBe(1);
  });

  it('TC-E21-10 octopus merge: exit 2', async () => {
    const s = await repo();
    s.branch('b1', 'main', [{ files: { [P.legacy]: edit(F, P.legacy, (v) => ({ ...v, description: 'b1' })) } }]);
    s.branch('b2', 'main', [{ files: { [P.custList]: edit(F, P.custList, (v) => ({ ...v, description: 'b2' })) } }]);
    s.checkout('main');
    const m = await s.run({ op: 'merge', branch: ['b1', 'b2'], noCommit: true });
    expect(m.code).toBe(0);
    const r = await merge(s);
    expect(r.exitCode).toBe(2);
    expect(r.message).toContain('octopus');
  });

  const setDesc = (p: string, d: string) => edit(F, p, (v) => { v.properties.name.description = d; return v; });
  const groupCase = (curD: [string, string, string], incD: [string, string, string]) => mergeCase(
    [{ files: { [P.custCreate]: setDesc(P.custCreate, curD[0]), [P.custGet]: setDesc(P.custGet, curD[1]), [P.custList]: setDesc(P.custList, curD[2]) } }],
    [{ files: { [P.custCreate]: setDesc(P.custCreate, incD[0]), [P.custGet]: setDesc(P.custGet, incD[1]), [P.custList]: setDesc(P.custList, incD[2]) } }],
  );

  it('TC-E21-11 identical conflict in 3 members of a copy group: one group; resolve <group-id> resolves all', async () => {
    const { s, code } = await groupCase(['Customer full name', 'Customer full name', 'Customer full name'], ['Name of the customer', 'Name of the customer', 'Name of the customer']);
    expect(code).toBe(1);
    const r = await merge(s);
    expect(r.groups.length).toBe(1);
    expect(r.groups[0]!.members.length).toBe(3);
    expect(r.groups[0]!.origin).toBe(P.custCreate);
    const res = await resolve(s, r.groups[0]!.id, { take: 'incoming', by: 'Ada' });
    expect(res.exitCode, res.message).toBe(0);
    for (const p of [P.custCreate, P.custGet, P.custList]) expect(val(s, p).properties.name.description).toBe('Name of the customer');
    const st = await withEnv(s.env, () => mergeStatus(s.dir));
    expect(st.open).toEqual([]);
    expect(st.trailers.length).toBe(3);
    expect(st.trailers[0]).toMatch(/^Apispectree-Decision: [0-9a-f]{12} incoming by Ada$/);
  });

  it('TC-E21-12 resolve one member alone: removed from the group; others remain grouped', async () => {
    const { s } = await groupCase(['X', 'X', 'X'], ['Y', 'Y', 'Y']);
    const r = await merge(s);
    const g = r.groups[0]!;
    const one = r.conflicts.find((c) => c.file === P.custGet)!;
    const res = await resolve(s, one.id, { take: 'current' });
    expect(res.exitCode).toBe(7);
    const st = s.mergeState()!;
    expect(st.groups[g.id]!.members).toEqual(g.members.filter((m) => m !== one.id));
    expect(st.conflicts[one.id]!.groupId).toBeUndefined();
    expect(val(s, P.custGet).properties.name.description).toBe('X');
  });

  it('TC-E21-13 members with different values: no group', async () => {
    const { s } = await groupCase(['A1', 'A2', 'A3'], ['B', 'B', 'B']);
    const r = await merge(s);
    expect(r.conflicts.filter((c) => c.rule === 'MG-007').length).toBe(3);
    expect(r.groups).toEqual([]);
  });

  const maxCase = () => mergeCase(
    [{ files: { 'api/shared/types/Email.yaml': edit(F, 'api/shared/types/Email.yaml', (v) => ({ ...v, maxLength: 200 })) } }],
    [{ files: { 'api/shared/types/Email.yaml': edit(F, 'api/shared/types/Email.yaml', (v) => ({ ...v, maxLength: 320 })) } }],
  );

  it('TC-E21-14 --take each valid value is applied; an invalid both on a scalar is refused with exit 2', async () => {
    for (const [take, want] of [['current', 200], ['incoming', 320], ['base', 254]] as const) {
      const { s } = await maxCase();
      const r = await merge(s);
      const c = r.conflicts.find((x) => x.rule === 'MG-001')!;
      expect(c.validTakes).toEqual(['current', 'incoming', 'base']);
      if (take === 'current') {
        const bad = await resolve(s, c.id, { take: 'both' });
        expect(bad.exitCode).toBe(2);
        expect(bad.message).toContain('not valid for MG-001');
      }
      const ok = await resolve(s, c.id, { take });
      expect(ok.exitCode, ok.message).toBe(0);
      expect(val(s, 'api/shared/types/Email.yaml').maxLength).toBe(want);
    }
  });

  it('TC-E21-15 --value-file that also changes another node: the resolution check rejects it', async () => {
    const X = 'api/shared/errors/FieldError.yaml';
    const { s } = await mergeCase(
      [{ files: { [X]: edit(F, X, (v) => { delete v.properties.message; return v; }) } }],
      [{ files: { [X]: edit(F, X, (v) => { v.required = ['field', 'message']; return v; }) } }],
    );
    const r = await merge(s);
    const c = r.conflicts.find((x) => x.rule === 'MG-013')!;
    expect(c).toBeDefined();
    const d = tempDir();
    tmp.push(d);
    const bad = join(d, 'bad.yaml');
    writeFileSync(bad, serializeValue({ type: 'object', description: 'sneaky extra change', required: ['field'], properties: { field: { type: 'string' } } }, 'Schema'));
    const rej = await resolve(s, c.id, { valueFile: bad });
    expect(rej.exitCode).toBe(2);
    expect(rej.message).toMatch(/outside/);
    const good = join(d, 'good.yaml');
    writeFileSync(good, serializeValue({ type: 'object', required: ['field'], properties: { field: { type: 'string' } } }, 'Schema'));
    const acc = await resolve(s, c.id, { valueFile: good });
    expect(acc.exitCode, acc.message).toBe(0);
    expect(val(s, X)).toEqual({ type: 'object', required: ['field'], properties: { field: { type: 'string' } } });
  });

  it('TC-E21-16 abort and repeat the merge: same conflict and group IDs', async () => {
    const { s } = await groupCase(['X', 'X', 'X'], ['Y', 'Y', 'Y']);
    const r1 = await merge(s);
    await s.run({ op: 'merge-abort' });
    await withEnv(s.env, () => abortState(s.dir));
    await s.run({ op: 'merge', branch: 'other', noCommit: true, noFf: true });
    const r2 = await merge(s);
    expect(r2.conflicts.map((c) => c.id).sort()).toEqual(r1.conflicts.map((c) => c.id).sort());
    expect(r2.groups.map((g) => g.id)).toEqual(r1.groups.map((g) => g.id));
  });

  it('TC-E21-17 --only-open --report md with API content containing mentions and links: reply lines present; content escaped', async () => {
    const evil = 'Ping @alice and see [click](https://evil.example/x) <img src=x onerror=alert(1)> #123';
    const { s } = await mergeCase(
      [{ files: { [P.legacy]: edit(F, P.legacy, (v) => ({ ...v, description: `${evil} current` })) } }],
      [{ files: { [P.legacy]: edit(F, P.legacy, (v) => ({ ...v, description: `${evil} incoming` })) } }],
    );
    const r = await merge(s);
    const md = mergeReportMarkdown(r, { onlyOpen: true });
    const c = r.conflicts.find((x) => x.state === 'open')!;
    expect(md).toContain(`\`/apispectree resolve ${c.id} current\``);
    expect(md).toContain(`\`/apispectree resolve ${c.id} incoming\``);
    // outside code spans and fenced blocks no API content survives
    const outside = md.replace(/^(~{3,})[^\n]*\n[\s\S]*?\n\1$/gm, '').replace(/(`+)[\s\S]*?\1/g, '');
    expect(outside).not.toContain('@alice');
    expect(outside).not.toContain('](https://evil');
    expect(outside).not.toContain('<img');
    expect(md).toContain('@alice'); // shown inside a fenced block
    expect(JSON.parse(JSON.stringify(mergeReportJson(r, { onlyOpen: true }))).conflicts.length).toBe(1);
  });

  it('TC-E21-18 --stage: only fully resolved files are staged', async () => {
    const E = 'api/shared/types/Email.yaml';
    const U = 'api/shared/types/Uuid.yaml';
    const { s } = await mergeCase(
      [{ files: { [E]: edit(F, E, (v) => ({ ...v, maxLength: 200 })), [U]: edit(F, U, (v) => ({ ...v, description: 'c' })) } }],
      [{ files: { [E]: edit(F, E, (v) => ({ ...v, maxLength: 320 })), [U]: edit(F, U, (v) => ({ ...v, description: 'i' })) } }],
    );
    const r = await merge(s);
    const ce = r.conflicts.find((c) => c.file === E)!;
    await resolve(s, ce.id, { take: 'incoming' });
    const r2 = await merge(s, { stage: true });
    expect(r2.staged).toEqual([E]);
    expect(s.unmerged()).toEqual([U]);
  });

  it('TC-E21-19 exit codes while conflicts remain / after all resolved: 7 / per findings', async () => {
    const { s } = await maxCase();
    const r = await merge(s);
    expect(r.exitCode).toBe(7);
    expect((await withEnv(s.env, () => mergeStatus(s.dir))).exitCode).toBe(7);
    const res = await resolve(s, r.conflicts[0]!.id, { take: 'incoming' });
    expect(res.exitCode).toBe(0);
    expect((await withEnv(s.env, () => mergeStatus(s.dir))).exitCode).toBe(0);
    // with a blocking finding that both parents already had, the exit code after resolution is 1 (findings)
    const E = 'api/shared/types/Email.yaml';
    const t = GitSandbox.create({ ...F, [P.legacy]: serializeValue({ type: 'object', properties: { x: { $ref: './Nope.yaml' } } }, 'Schema') });
    sandboxes.push(t);
    initRepoFiles(t.dir, { root: 'api' });
    t.git(['add', '-A']);
    t.commit({ message: 'init' });
    await t.install({ driverPath: driver });
    t.branch('feat', 'main', [{ files: { [E]: edit(F, E, (v) => ({ ...v, maxLength: 200 })) } }]);
    t.branch('other', 'main', [{ files: { [E]: edit(F, E, (v) => ({ ...v, maxLength: 320 })) } }]);
    t.checkout('feat');
    await t.run({ op: 'merge', branch: 'other' });
    const r3 = await merge(t);
    expect(r3.conflicts.filter((c) => c.state === 'open').map((c) => c.rule)).toEqual(['MG-001']);
    const res3 = await resolve(t, r3.conflicts.find((c) => c.rule === 'MG-001')!.id, { take: 'current' });
    expect(res3.exitCode).toBe(1);
    expect(existsSync(join(t.dir, P.legacy))).toBe(true);
  });

  it('TC-E21-20 conflict markers in operation.yaml: no extra MG-010 #TR-002; resolving the text conflict alone completes the merge', async () => {
    const { s } = await mergeCase(
      [{ files: { [P.getOp]: edit(F, P.getOp, (v) => ({ ...v, summary: 'Get one order' })) } }],
      [{ files: { [P.getOp]: edit(F, P.getOp, (v) => ({ ...v, summary: 'Fetch an order' })) } }],
    );
    expect(s.read(P.getOp)).toContain('<<<<<<<');
    const r = await merge(s);
    const open = r.conflicts.filter((c) => c.state === 'open');
    expect(open.map((c) => `${c.rule} ${c.identityPath}`)).toEqual(['MG-007 summary']);
    expect(r.conflicts.some((c) => c.identityPath.endsWith('#TR-002'))).toBe(false);
    const res = await resolve(s, open[0]!.id, { take: 'incoming' });
    expect(res.exitCode, res.message).toBe(0);
    expect(val(s, P.getOp).summary).toBe('Fetch an order');
    const r2 = await merge(s);
    expect(r2.conflicts.filter((c) => c.state === 'open')).toEqual([]);
    expect(r2.exitCode).toBe(0);
  });

  it('TC-E21-21 conflict classification uses the compare rules: bounds per direction, pattern change breaking', async () => {
    const R = P.getResp; // reached only from a success response
    const T = 'api/shared/types/TenantId.yaml'; // reached only as a parameter (request)
    const base = { ...F, [R]: edit(F, R, (v) => ({ ...v, maxProperties: 10 })), [T]: edit(F, T, (v) => ({ ...v, maxLength: 40 })) };
    const s = GitSandbox.create(base);
    sandboxes.push(s);
    initRepoFiles(s.dir, { root: 'api' });
    s.git(['add', '-A']);
    s.commit({ message: 'init' });
    await s.install({ driverPath: driver });
    s.branch('feat', 'main', [{ files: { [R]: edit(base, R, (v) => ({ ...v, maxProperties: 5 })), [T]: edit(base, T, (v) => ({ ...v, maxLength: 20, pattern: '^[a-z0-9-]{3,20}$' })) } }]);
    s.branch('other', 'main', [{ files: { [R]: edit(base, R, (v) => ({ ...v, maxProperties: 20 })), [T]: edit(base, T, (v) => ({ ...v, maxLength: 64, pattern: '^[a-z-]{3,64}$' })) } }]);
    s.checkout('feat');
    await s.run({ op: 'merge', branch: 'other', noCommit: true, noFf: true });
    const r = await merge(s);
    const cls = Object.fromEntries(r.conflicts.map((c) => [`${c.file.split('/').pop()} ${c.identityPath}`, c.classification]));
    // response data: a tighter maximum is non-breaking, a looser one breaking (inverted)
    expect(cls['V1GetOrderResponse.yaml maxProperties']).toEqual({ current: 'non-breaking', incoming: 'breaking' });
    // request data: tightening breaks, loosening does not; any pattern change breaks
    expect(cls['TenantId.yaml maxLength']).toEqual({ current: 'breaking', incoming: 'non-breaking' });
    expect(cls['TenantId.yaml pattern']).toEqual({ current: 'breaking', incoming: 'breaking' });
    expect(Object.values(cls).flatMap((c) => [c.current, c.incoming])).not.toContain('unclassified');
    // a shared type used in both directions: worst over both (Email is in requests and responses)
    expect(classifyConflictSides('maxLength', { base: 254, current: 200, incoming: 320 }, 'scalar', ['request', 'response'])).toEqual({ current: 'breaking', incoming: 'breaking' });
    expect(classifyConflictSides('description', { base: 'a', current: 'b', incoming: 'c' }, 'text')).toEqual({ current: 'annotation', incoming: 'annotation' });
  });
});
