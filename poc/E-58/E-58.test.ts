import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { measure, note } from '../lib.ts';
import { baseState, edit, editInPlace, F, K, rng } from '../E-56/fixture.ts';
import { commitFiles, filesOf, inSb, run, setup, stateOfRev } from './scenario.ts';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { cloneState, type TreeState } from '../../src/change/state.ts';
import { versionAuto, versionEndpoint, operationsOf } from '../../src/entity/version.ts';
import { apiContent, computeDelta } from '../../src/change/delta.ts';
import { rebaseAbort, rebaseContinue, rebaseResolve, rebaseStatus, replayOnto } from '../../src/change/rebase.ts';
import { conflictIdOf } from '../../src/change/conflicts.ts';
import { prepare } from '../../src/workflow/prepare.ts';
import { initRepoFiles } from '../../src/vcs/install.ts';
import { randomEdits } from '../E-57/edits.ts';

const X = 'E-58';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const boxes: GitSandbox[] = [];
afterAll(() => { for (const b of boxes) b.cleanup(); });
const keep = <T extends { sb: GitSandbox }>(s: T): T => { boxes.push(s.sb); return s; };
const rev = (v: Any) => v?.['x-aspec-rev'];

let B: TreeState;
beforeAll(async () => { B = await baseState(); });

/** After a clean rebase: replaying the delta on the result finds every operation already there (nothing lost). */
async function nothingLost(base: TreeState, head: TreeState, result: TreeState): Promise<string[]> {
  const d = await computeDelta(base, head);
  // an intent whose product the result already has replays as C3 (target exists): take the existing element, so the
  // edits that depend on the intent are checked against it
  const intents = d.operations.filter((o) => ['version', 'fork-entity', 'rename', 'move'].includes(o.op));
  const resolutions = new Map(intents.map((o) => { const id = conflictIdOf(['intent', o.op, o.kind, o.from, o.to ?? String(o.version ?? '')]); return [id, { conflict: id, decision: 'existing' as const }]; }));
  const r = await replayOnto({ base, head, target: result, delta: d, noBreakingCheck: true, resolutions });
  return r.entries.filter((e) => e.op && e.case !== 'A3' && !(e.case === 'resolved' && intents.some((o) => o.id === e.op))).map((e) => `${e.op} ${e.case} ${e.element}`);
}

describe('E-58 rebase by delta replay', () => {
  it('TC-E58-01 A1: only stamps and uses clash; clean, new stamps T\'+1', async () => {
    // both tickets are prepared against the same main; LB-900 changes Schedule, LB-123 changes CoreSymbol; both reach GET symbol
    const sb = GitSandbox.create(filesOf(B));
    boxes.push(sb);
    const prep = (branch: string) => inSb(sb, () => prepare({ cwd: sb.dir, target: 'main', branch, validate: false, engine: 'none' }));
    sb.branch('feature/LB-900-schedule', 'main', [{ files: commitFiles(B, edit(B, F.schedule, (v) => { v.properties.name.description = 'Display name'; })) }]);
    expect((await prep('feature/LB-900-schedule')).status).toBe('prepared');
    sb.branch('feature/LB-123-symbol', 'main', [{ files: commitFiles(B, edit(B, F.core, (v) => { v.properties.name.description = 'Symbol name'; })) }]);
    expect((await prep('feature/LB-123-symbol')).status).toBe('prepared');
    sb.checkout('main');
    sb.git(['merge', '--ff-only', 'feature/LB-900-schedule']);
    sb.checkout('feature/LB-123-symbol');
    const head = await stateOfRev(sb, 'HEAD');
    const tgt = await stateOfRev(sb, 'main');
    expect(rev(head.files.get(F.get)!.value).changes['1']).toBe('LB-123');
    expect(rev(tgt.files.get(F.get)!.value).changes['1']).toBe('LB-900');
    const r = await run(sb);
    expect(r.status).toBe('done');
    expect(r.conflicts).toEqual([]);
    expect(r.counts.A1).toBeGreaterThan(0);
    const res = await stateOfRev(sb, 'HEAD');
    const g = rev(res.files.get(F.get)!.value);
    expect(g.revision).toBe(2);
    expect(g.changes).toEqual({ '1': 'LB-900', '2': 'LB-123' });
    expect(rev(res.files.get(F.core)!.value).revision).toBe(1);
    measure(X, 'TC-E58-01 counts', r.counts);
  });

  it('TC-E58-02 A2: elements untouched on the target are applied', async () => {
    const H = edit(B, F.lp, (v) => { v.properties.region = { type: 'string', maxLength: 16 }; });
    const T = edit(B, F.schedule, (v) => { v.properties.weekend = { type: 'boolean' }; });
    const { sb } = keep(setup(B, H, T));
    const r = await run(sb);
    expect(r.status).toBe('done');
    expect(r.entries.map((e) => e.case)).toEqual(['A2']);
    const res = apiContent(await stateOfRev(sb, 'HEAD'));
    expect((res.files.get(F.lp)!.value as Any).properties.region).toBeDefined();
    expect((res.files.get(F.schedule)!.value as Any).properties.weekend).toBeDefined();
  });

  it('TC-E58-03 A3: the same change landed through another MR is skipped and reported', async () => {
    const H = edit(edit(B, F.lp, (v) => { v.properties.region = { type: 'string', maxLength: 16 }; }), F.core, (v) => { v.properties.name.maxLength = 80; });
    const T = edit(B, F.core, (v) => { v.properties.name.maxLength = 80; });
    const { sb } = keep(setup(B, H, T));
    const r = await run(sb);
    expect(r.status).toBe('done');
    const a3 = r.entries.filter((e) => e.case === 'A3');
    expect(a3).toHaveLength(1);
    expect(a3[0]!.detail).toBe('already on target');
  });

  it('TC-E58-04 A4: different properties, enum values and parameters merge', async () => {
    // the list endpoint's `sort` parameter has an enum (request position: adding values is non-breaking)
    const B4 = edit(B, F.list, (v) => { v.parameters.find((p: Any) => p.name === 'sort').schema.enum = ['name', 'id']; });
    const sortEnum = (val: string) => (v: Any) => { v.parameters.find((p: Any) => p.name === 'sort').schema.enum.push(val); };
    const H = edit(edit(edit(B4, F.core, (v) => { v.properties.description = { type: 'string' }; }), F.list, sortEnum('price')), F.get, (v) => { v.parameters.push({ name: 'fields', in: 'query', schema: { type: 'string' } }); });
    const T = edit(edit(edit(B4, F.core, (v) => { v.properties.isin = { type: 'string' }; }), F.list, sortEnum('updatedAt')), F.get, (v) => { v.parameters.push({ name: 'expand', in: 'query', schema: { type: 'string' } }); });
    const { sb } = keep(setup(B4, H, T));
    const r = await run(sb);
    expect(r.status, JSON.stringify(r.conflicts)).toBe('done');
    expect(r.entries.every((e) => e.case === 'A4')).toBe(true);
    const res = apiContent(await stateOfRev(sb, 'HEAD'));
    expect(Object.keys((res.files.get(F.core)!.value as Any).properties)).toEqual(expect.arrayContaining(['description', 'isin']));
    expect((res.files.get(F.list)!.value as Any).parameters.find((p: Any) => p.name === 'sort').schema.enum).toEqual(expect.arrayContaining(['price', 'updatedAt']));
    expect((res.files.get(F.get)!.value as Any).parameters.map((p: Any) => p.name)).toEqual(expect.arrayContaining(['fields', 'expand']));
    expect(await nothingLost(B4, H, res)).toEqual([]);
  });

  it('TC-E58-05 A5: version intent after another MR changed v1: v2 re-created from the new v1 plus the ticket\'s edits', async () => {
    const H0 = (await versionEndpoint(B, K.get, {})).state;
    const H = edit(H0, 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml', (v) => { v.summary = 'Get a core symbol (v2)'; });
    const T = edit(B, F.get, (v) => { v.responses['400'] = { description: 'Bad id' }; });
    const { sb } = keep(setup(B, H, T));
    const r = await run(sb);
    expect(r.status).toBe('done');
    expect(r.entries.find((e) => e.case === 'A5')).toBeDefined();
    const res = apiContent(await stateOfRev(sb, 'HEAD'));
    const v2 = res.files.get('paths/v2/core/symbols/getApiV2CoreSymbol.yaml')!.value as Any;
    expect(v2.summary).toBe('Get a core symbol (v2)');
    expect(v2.responses['400']).toEqual({ description: 'Bad id' });
    expect((res.files.get(F.get)!.value as Any).deprecated).toBe(true);
  });

  it('TC-E58-05 A5 (re-derive): both tickets versioned the same endpoint; the replay re-derives the split on the new target', async () => {
    // LB-900 (landed) removed quoteAsset and created v2; LB-123 tightens name (breaking for requests) and ran version --auto
    const removeQuote = edit(edit(edit(B, F.core, (v) => { delete v.properties.quoteAsset; }), F.read, (v) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'quoteAsset'); }), F.create, (v) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'quoteAsset'); });
    const T = (await versionAuto(B, removeQuote)).state;
    const intended = edit(B, F.core, (v) => { v.properties.name.maxLength = 32; });
    const V = await versionAuto(B, intended);
    expect(V.endpoints.map((e) => e.to)).toContain('POST /api/v2/core/symbols');
    const sb = GitSandbox.create(filesOf(B));
    boxes.push(sb);
    sb.branch('feature/LB-123-x', 'main', [{ files: commitFiles(B, intended), message: 'LB-123 names up to 32' }, { files: commitFiles(intended, V.state), message: 'LB-123: version --auto\n\nAspec-Version: auto' }]);
    sb.checkout('main');
    sb.commit({ files: commitFiles(B, T), message: 'LB-900 remove quoteAsset (v2)' });
    sb.checkout('feature/LB-123-x');
    const r = await run(sb);
    expect(r.status, JSON.stringify(r.conflicts)).toBe('done');
    const rederived = r.entries.find((e) => e.element === 'version --auto')!;
    expect(rederived.case).toBe('A5');
    const res = apiContent(await stateOfRev(sb, 'HEAD'));
    const ops = [...operationsOf(res).keys()];
    expect(ops).toContain('POST /api/v3/core/symbols');
    expect((res.files.get('paths/v2/core/symbols/postApiV2CoreSymbols.yaml')!.value as Any).deprecated).toBe(true);
    // two commits on main: the intended change and the split, so a later rebase can re-derive again
    expect(sb.git(['log', '--format=%s', '-2']).stdout.trim().split('\n')).toEqual([expect.stringMatching(/^LB-123: /), 'LB-123: intended change (rebased)']);
    expect(sb.git(['log', '-1', '--format=%B']).stdout).toContain('Aspec-Version: auto');
    note(X, `TC-E58-05 re-derive mode: a ticket versioned by \`version --auto\` replays its intended change and re-derives the split on the new target (here v3 next to the other ticket's v2): ${rederived.detail}.`);
  });

  it('TC-E58-06 C1: same property changed to different values: both values, both tickets, every affected endpoint', async () => {
    const H = edit(B, F.core, (v) => { v.properties.priceDigits.description = 'Decimals of the price'; });
    const T = edit(B, F.core, (v) => { v.properties.priceDigits.description = 'Price precision'; });
    const sb = GitSandbox.create(filesOf(B));
    boxes.push(sb);
    sb.branch('feature/LB-123-x', 'main', [{ files: commitFiles(B, H) }]);
    sb.branch('feature/LB-900-t', 'main', [{ files: commitFiles(B, T) }]);
    await inSb(sb, () => prepare({ cwd: sb.dir, target: 'main', branch: 'feature/LB-900-t', validate: false, engine: 'none' }));
    sb.checkout('main');
    sb.git(['merge', '--ff-only', 'feature/LB-900-t']);
    sb.checkout('feature/LB-123-x');
    const r = await run(sb);
    expect(r.status).toBe('conflicts');
    expect(r.conflicts).toHaveLength(1);
    const c = r.conflicts[0]!;
    expect(c).toMatchObject({ case: 'C1', element: 'entity CoreSymbol', path: 'properties/priceDigits/description', values: { base: undefined, target: 'Price precision', branch: 'Decimals of the price' }, tickets: { target: 'LB-900', branch: 'LB-123' } });
    expect(c.endpoints.map((e) => e.key)).toEqual([K.get, K.post, K.put]);
    expect(c.endpoints.every((e) => e.target === 'annotation' && e.branch === 'annotation')).toBe(true);
    await inSb(sb, () => rebaseAbort(sb.dir));
  });

  it('TC-E58-07 C2: view deleted on the target and changed on the branch, and the reverse', async () => {
    // target removes the update view (PUT now uses the create view)
    const del = (s: TreeState) => edit(edit(s, F.update, () => null), F.put, (v) => { v.requestBody.content['application/json'].schema.$ref = '../../../../model/CoreSymbol/views/create.yaml'; });
    const chg = (s: TreeState) => edit(s, F.update, (v) => { v.allOf[1].properties.priceDigits.maximum = 4; });
    const a = keep(setup(B, chg(B), del(B)));
    const r1 = await run(a.sb);
    expect(r1.status).toBe('conflicts');
    expect(r1.conflicts.map((c) => c.case)).toEqual(['C2']);
    expect(r1.conflicts[0]!.detail).toContain('removed on the target');
    const b = keep(setup(B, del(B), chg(B)));
    const r2 = await run(b.sb);
    expect(r2.status).toBe('conflicts');
    expect(r2.conflicts.map((c) => c.case)).toContain('C2');
    expect(r2.conflicts.find((c) => c.case === 'C2')!.detail).toContain('removed on the branch');
  });

  it('TC-E58-08 C3: another MR already created the same v2 endpoint; option to apply the edits to it', async () => {
    const V = (await versionEndpoint(B, K.get, {})).state;
    const H = edit(V, 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml', (v) => { v.summary = 'Get v2 (LB-123)'; });
    const T = edit(V, 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml', (v) => { v.description = 'Created by LB-900'; });
    const { sb } = keep(setup(B, H, T));
    const r = await run(sb);
    expect(r.status).toBe('conflicts');
    const c = r.conflicts.find((x) => x.case === 'C3')!;
    expect(c.options).toContain('existing');
    expect(c.commands).toContain(`aspec rebase resolve ${c.id} --take existing`);
    expect((await inSb(sb, () => rebaseResolve(sb.dir, c.id, { take: 'existing' }))).ok).toBe(true);
    const r2 = await inSb(sb, () => rebaseContinue(sb.dir));
    expect(r2.status).toBe('done');
    const v2 = apiContent(await stateOfRev(sb, 'HEAD')).files.get('paths/v2/core/symbols/getApiV2CoreSymbol.yaml')!.value as Any;
    expect(v2.summary).toBe('Get v2 (LB-123)');
    expect(v2.description).toBe('Created by LB-900');
  });

  it('TC-E58-09 C4: a view requires a field the target removed; a $ref to a view deleted on the target', async () => {
    const H = edit(B, F.update, (v) => { v.allOf[1].required = ['volumeDigits']; });
    const T = edit(edit(B, F.core, (v) => { delete v.properties.volumeDigits; }), F.read, (v) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'volumeDigits'); });
    const T2 = edit(edit(T, F.create, (v) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'volumeDigits'); }), F.summary, (v) => { delete v.allOf[1].properties.volumeDigits; });
    const a = keep(setup(B, H, T2));
    const r1 = await run(a.sb);
    expect(r1.status).toBe('conflicts');
    expect(r1.conflicts.map((c) => [c.case, c.rule])).toContainEqual(['C4', 'ME-007']);
    // a new endpoint referencing the update view, which the target deletes
    const H2 = edit(B, 'paths/v1/core/symbols/bulk/patchApiV1CoreSymbolsBulk.yaml', () => ({ 'x-aspec-route': 'PATCH /api/v1/core/symbols/bulk', requestBody: { content: { 'application/json': { schema: { $ref: '../../../../../model/CoreSymbol/views/update.yaml' } } } }, responses: { '204': { description: 'ok' } } }));
    const Td = edit(edit(B, F.update, () => null), F.put, (v) => { v.requestBody.content['application/json'].schema.$ref = '../../../../model/CoreSymbol/views/create.yaml'; });
    const b = keep(setup(B, H2, Td));
    const r2 = await run(b.sb);
    expect(r2.status).toBe('conflicts');
    expect(r2.conflicts.map((c) => c.rule)).toContain('CC-009');
  });

  it('TC-E58-10 C5: the target released the endpoint the branch changed in place; resolve --version', async () => {
    // the LP endpoints are not released at B (release baseline); the branch tightens the LP create view in place
    const H = edit(B, 'model/Lp/views/create.yaml', (v) => { v.allOf[1].required.push('enabled'); });
    const T = edit(B, F.schedule, (v) => { v.properties.weekend = { type: 'boolean' }; });
    const { sb } = keep(setup(B, H, T));
    sb.git(['tag', 'release-2', 'main']);
    const r = await run(sb, { baseline: 'release-2' });
    expect(r.status).toBe('conflicts');
    const c = r.conflicts.find((x) => x.case === 'C5')!;
    expect(c.element).toBe('endpoint POST /api/v1/lps');
    expect(c.commands).toContain(`aspec rebase resolve ${c.id} --version`);
    expect((await inSb(sb, () => rebaseResolve(sb.dir, c.id, { version: true }))).ok).toBe(true);
    const r2 = await inSb(sb, () => rebaseContinue(sb.dir));
    expect(r2.status).toBe('done');
    const res = apiContent(await stateOfRev(sb, 'HEAD'));
    expect(operationsOf(res).has('POST /api/v2/lps')).toBe(true);
    expect((res.files.get(F.postLps)!.value as Any).deprecated).toBe(true);
  });

  it('TC-E58-11 clean result: one commit on T\' with trailers; --strategy merge gives the same tree; push with --force-with-lease', async () => {
    const H = edit(B, F.lp, (v) => { v.properties.region = { type: 'string' }; });
    const T = edit(B, F.schedule, (v) => { v.properties.weekend = { type: 'boolean' }; });
    const a = keep(setup(B, H, T));
    const old = a.sb.head();
    const r = await run(a.sb);
    expect(r.status).toBe('done');
    const parents = a.sb.git(['rev-list', '--parents', '-n', '1', 'HEAD']).stdout.trim().split(' ');
    expect(parents.slice(1)).toEqual([a.sb.head('main')]);
    const body = a.sb.git(['log', '-1', '--format=%B']).stdout;
    expect(body).toMatch(/^LB-123: /);
    for (const t of ['Aspec-Ticket: LB-123', `Aspec-Target: ${a.sb.head('main')}`, 'Aspec-Delta: sha256:', `Aspec-Rebased-From: ${old}`]) expect(body).toContain(t);
    expect(r.pushCommand).toBe(`git push --force-with-lease=feature/LB-123-x:${old} origin feature/LB-123-x`);
    const b = keep(setup(B, H, T));
    const oldB = b.sb.head();
    const r2 = await run(b.sb, { strategy: 'merge' });
    expect(r2.status).toBe('done');
    const p2 = b.sb.git(['rev-list', '--parents', '-n', '1', 'HEAD']).stdout.trim().split(' ');
    expect(p2.slice(1)).toEqual([oldB, b.sb.head('main')]);
    expect(b.sb.git(['rev-parse', 'HEAD^{tree}']).stdout).toBe(a.sb.git(['rev-parse', 'HEAD^{tree}']).stdout);
    // the result is mergeable into main without conflicts
    a.sb.checkout('main');
    expect(a.sb.git(['merge', '--no-edit', 'feature/LB-123-x'], { allowFail: true }).code).toBe(0);
    note(X, 'TC-E58-11: the single-commit result (force-push) and the --strategy merge result have byte-identical trees; the merge commit avoids the force-push and keeps the branch history (EMD §13.10 item 4 can be left to the team).');
  });

  it('TC-E58-12 the user\'s checkout is untouched until success (temporary worktree)', async () => {
    const H = edit(B, F.core, (v) => { v.properties.priceDigits.description = 'Decimals'; });
    const T = edit(B, F.core, (v) => { v.properties.priceDigits.description = 'Precision'; });
    const { sb } = keep(setup(B, H, T));
    const head = sb.head();
    const before = sb.read(`api/${F.core}`);
    const r = await run(sb);
    expect(r.status).toBe('conflicts');
    expect(sb.head()).toBe(head);
    expect(sb.read(`api/${F.core}`)).toBe(before);
    expect(sb.status()).toBe('');
    expect(sb.git(['worktree', 'list']).stdout.split('\n').filter(Boolean)).toHaveLength(2);
    expect(await inSb(sb, () => rebaseStatus(sb.dir, 'text'))).toContain('C1');
    await inSb(sb, () => rebaseResolve(sb.dir, r.conflicts[0]!.id, { take: 'branch' }));
    const r2 = await inSb(sb, () => rebaseContinue(sb.dir));
    expect(r2.status).toBe('done');
    expect(sb.head()).not.toBe(head);
    expect(sb.status()).toBe('');
    expect(sb.git(['worktree', 'list']).stdout.split('\n').filter(Boolean)).toHaveLength(1);
    expect(sb.read(`api/${F.core}`)).toContain('Decimals');
  });

  it('TC-E58-13 comparison with git rebase plus the semantic driver on 30 scenarios', async () => {
    const { buildMergeDriver } = await import('../../build.mjs');
    const driver: string = await buildMergeDriver();
    type Sc = { name: string; h: (s: TreeState) => TreeState | Promise<TreeState>; t: (s: TreeState) => TreeState; decide: boolean };
    const fld = (f: string, k: string, val: unknown) => (s: TreeState) => edit(s, F.core, (v) => { v.properties[f][k] = val; });
    const add = (file: string, f: string) => (s: TreeState) => edit(s, file, (v) => { v.properties[f] = { type: 'string' }; });
    const both = (...fs: ((s: TreeState) => TreeState)[]) => (s: TreeState) => fs.reduce((x, f) => f(x), s);
    const delUpdate = (s: TreeState) => edit(edit(s, F.update, () => null), F.put, (v) => { v.requestBody.content['application/json'].schema.$ref = '../../../../model/CoreSymbol/views/create.yaml'; });
    // every branch is a valid ticket on its own (non-breaking, so `prepare` stamps it); `decide` is the ground truth
    const sortEnum = (val: string) => (s: TreeState) => edit(s, F.list, (v) => { v.parameters.find((p: Any) => p.name === 'sort').schema.enum.push(val); });
    const readOver = (fn: (o: Any) => void) => (s: TreeState) => edit(s, F.read, (v) => { fn(v.allOf[1]); });
    const scs: Sc[] = [
      { name: 'different entities', h: add(F.lp, 'region'), t: add(F.schedule, 'weekend'), decide: false },
      { name: 'same entity, different fields', h: add(F.core, 'description'), t: add(F.core, 'isin'), decide: false },
      { name: 'same field, different keywords', h: fld('name', 'description', 'Name'), t: fld('name', 'title', 'Symbol name'), decide: false },
      { name: 'same field, same value', h: fld('name', 'title', 'Name'), t: fld('name', 'title', 'Name'), decide: false },
      { name: 'same field, different titles', h: fld('name', 'title', 'Name'), t: fld('name', 'title', 'Symbol name'), decide: true },
      { name: 'same description, different text', h: fld('baseAsset', 'description', 'Base'), t: fld('baseAsset', 'description', 'Base asset'), decide: true },
      { name: 'request enum values', h: sortEnum('price'), t: sortEnum('updatedAt'), decide: false },
      { name: 'parameters', h: (s) => edit(s, F.list, (v) => { v.parameters.push({ name: 'a', in: 'query', schema: { type: 'string' } }); }), t: (s) => edit(s, F.list, (v) => { v.parameters.push({ name: 'b', in: 'query', schema: { type: 'string' } }); }), decide: false },
      { name: 'responses', h: (s) => edit(s, F.get, (v) => { v.responses['409'] = { description: 'Conflict' }; }), t: (s) => edit(s, F.get, (v) => { v.responses['410'] = { description: 'Gone' }; }), decide: false },
      { name: 'same parameter loosened differently', h: (s) => edit(s, F.list, (v) => { v.parameters.find((p: Any) => p.name === 'limit').schema.maximum = 2000; }), t: (s) => edit(s, F.list, (v) => { v.parameters.find((p: Any) => p.name === 'limit').schema.maximum = 5000; }), decide: true },
      { name: 'response view required vs entity field', h: readOver((o) => { o.required.push('updatedAt'); }), t: add(F.core, 'isin'), decide: false },
      { name: 'two response views of one entity', h: readOver((o) => { o.properties.volumeDigits = { maximum: 10 }; }), t: (s) => edit(s, F.summary, (v) => { v.allOf[1].properties.name = { maxLength: 32 }; }), decide: false },
      { name: 'same view tightening differently', h: readOver((o) => { o.properties.priceDigits = { maximum: 10 }; }), t: readOver((o) => { o.properties.priceDigits = { maximum: 12 }; }), decide: true },
      { name: 'view deleted vs changed', h: (s) => edit(s, F.update, (v) => { v.allOf[1].properties.priceDigits.description = 'Decimals (update)'; }), t: delUpdate, decide: true },
      { name: 'require a field the target removed', h: readOver((o) => { o.required.push('updatedAt'); }), t: (s) => both((x) => edit(x, F.core, (v) => { delete v.properties.updatedAt; }), (x) => edit(x, F.summary, (v) => { delete v.allOf[1].properties.updatedAt; }))(s), decide: true },
      { name: 'reference to a deleted view', h: (s) => edit(s, 'paths/v1/core/symbols/bulk/patchApiV1CoreSymbolsBulk.yaml', () => ({ 'x-aspec-route': 'PATCH /api/v1/core/symbols/bulk', requestBody: { content: { 'application/json': { schema: { $ref: '../../../../../model/CoreSymbol/views/update.yaml' } } } }, responses: { '204': { description: 'ok' } } })), t: delUpdate, decide: true },
      { name: 'contradictory bounds in one view', h: readOver((o) => { o.properties.name = { maxLength: 8 }; }), t: readOver((o) => { o.properties.name = { minLength: 10 }; }), decide: true },
      { name: 'version vs v1 change', h: async (s: TreeState) => (await versionEndpoint(s, K.get, {})).state, t: (s: TreeState) => edit(s, F.get, (v) => { v.responses['400'] = { description: 'Bad id' }; }), decide: false },
      { name: 'examples, different records', h: (s) => edit(s, F.examples, (v) => { v.ethusd = { id: 3, name: 'ETHUSD' }; }), t: (s) => edit(s, F.examples, (v) => { v.xauusd = { id: 4, name: 'XAUUSD' }; }), decide: false },
      { name: 'examples, same record differently', h: (s) => edit(s, F.examples, (v) => { v.eurusd.name = 'EUR/USD'; }), t: (s) => edit(s, F.examples, (v) => { v.eurusd.name = 'EUR-USD'; }), decide: true },
      { name: 'shared error properties', h: add('shared/errors/CpError.yaml', 'traceId'), t: add('shared/errors/CpError.yaml', 'hint'), decide: false },
      { name: 'new endpoints in one folder', h: (s) => edit(s, 'paths/v1/core/symbols/x/getApiV1CoreSymbolsX.yaml', () => ({ 'x-aspec-route': 'GET /api/v1/core/symbols/x', responses: { '200': { description: 'x' } } })), t: (s) => edit(s, 'paths/v1/core/symbols/y/getApiV1CoreSymbolsY.yaml', () => ({ 'x-aspec-route': 'GET /api/v1/core/symbols/y', responses: { '200': { description: 'y' } } })), decide: false },
      { name: 'same new endpoint twice, different', h: (s) => edit(s, 'paths/v1/core/symbols/x/getApiV1CoreSymbolsX.yaml', () => ({ 'x-aspec-route': 'GET /api/v1/core/symbols/x', responses: { '200': { description: 'x1' } } })), t: (s) => edit(s, 'paths/v1/core/symbols/x/getApiV1CoreSymbolsX.yaml', () => ({ 'x-aspec-route': 'GET /api/v1/core/symbols/x', responses: { '200': { description: 'x2' } } })), decide: true },
      { name: 'parameter description vs its schema', h: (s) => edit(s, F.list, (v) => { v.parameters.find((p: Any) => p.name === 'limit').description = 'Page size'; }), t: (s) => edit(s, F.list, (v) => { v.parameters.find((p: Any) => p.name === 'limit').schema.maximum = 2000; }), decide: false },
      { name: 'reordered properties vs new property', h: (s) => edit(s, F.core, (v) => { const p = v.properties; v.properties = { updatedAt: p.updatedAt, ...p }; }), t: add(F.core, 'isin'), decide: false },
      { name: 'removed example record vs its change', h: (s) => edit(s, F.examples, (v) => { delete v.btcusd; }), t: (s) => edit(s, F.examples, (v) => { v.btcusd.name = 'XBTUSD'; }), decide: true },
      { name: 'operation summary vs response', h: (s) => edit(s, F.put, (v) => { v.summary = 'Replace a symbol'; }), t: (s) => edit(s, F.put, (v) => { v.responses['409'] = { description: 'Conflict' }; }), decide: false },
      { name: 'LP and LpSymbol', h: add(F.lp, 'region'), t: add('model/LpSymbol/LpSymbol.yaml', 'note'), decide: false },
      { name: 'embedded view changed vs embedding view', h: (s) => edit(s, F.scheduleSummary, (v) => { v.allOf[1].required.push('timezone'); delete v.allOf[1].properties.timezone; }), t: readOver((o) => { o.required.push('updatedAt'); }), decide: false },
      { name: 'forked entity vs v1 constraint', h: async (s: TreeState) => (await versionAuto(s, edit(s, F.core, (v) => { v.properties.volumeDigits = { type: 'string' }; }), { forkEntity: true })).state, t: readOver((o) => { o.properties.volumeDigits = { maximum: 18 }; }), decide: false },
    ];
    expect(scs).toHaveLength(30);
    const rows: Record<string, unknown>[] = [];
    let askedAspec = 0, askedGit = 0, silentAspec = 0, silentGit = 0, lostAspec = 0, lostGit = 0;
    for (const sc of scs) {
      const B13 = edit(B, F.list, (v) => { v.parameters.find((p: Any) => p.name === 'sort').schema.enum = ['name', 'id']; });
      const H = await sc.h(B13);
      const T = await sc.t(B13);
      const sb = GitSandbox.create(filesOf(B13));
      boxes.push(sb);
      initRepoFiles(sb.dir, { root: 'api' });
      sb.git(['add', '-A']);
      sb.commit({ message: 'init' });
      await sb.install({ driverPath: driver });
      const B1 = sb.head();
      sb.branch('feature/LB-123-x', 'main', [{ files: commitFiles(B13, H) }]);
      const pr = await inSb(sb, () => prepare({ cwd: sb.dir, target: 'main', branch: 'feature/LB-123-x', validate: false, engine: 'none' }));
      sb.branch('feature/LB-900-t', B1, [{ files: commitFiles(B13, T) }]);
      await inSb(sb, () => prepare({ cwd: sb.dir, target: 'main', branch: 'feature/LB-900-t', validate: false, engine: 'none' }));
      sb.checkout('main');
      sb.git(['merge', '--ff-only', 'feature/LB-900-t']);
      sb.checkout('feature/LB-123-x');
      const oldHead = sb.head();
      const headState = await stateOfRev(sb, oldHead);
      const baseState0 = await stateOfRev(sb, B1);
      // aspec rebase
      const r = await run(sb);
      const aAsked = r.status === 'conflicts' ? r.conflicts.length : 0;
      let aLost: string[] = [];
      if (r.status === 'done') aLost = await nothingLost(baseState0, headState, apiContent(await stateOfRev(sb, 'HEAD')));
      else await inSb(sb, () => rebaseAbort(sb.dir));
      // git rebase with the semantic driver, from the same branch head
      sb.git(['reset', '-q', '--hard', oldHead]);
      const g = sb.git(['rebase', '--merge', 'main'], { allowFail: true });
      const gAsked = g.code === 0 ? 0 : sb.unmerged().length || 1;
      let gLost: string[] = [];
      if (g.code === 0) gLost = await nothingLost(baseState0, headState, apiContent(await stateOfRev(sb, 'HEAD')));
      else sb.git(['rebase', '--abort'], { allowFail: true });
      if (aAsked) askedAspec++;
      if (gAsked) askedGit++;
      if (sc.decide && !aAsked) silentAspec++;
      if (sc.decide && !gAsked) silentGit++;
      if (!sc.decide && aLost.length) lostAspec++;
      if (!sc.decide && gLost.length) lostGit++;
      expect(pr.status, `${sc.name}: the branch must be a valid ticket (${pr.findings.map((f) => f.rule).join(', ')})`).toBe('prepared');
      rows.push({ name: sc.name, decide: sc.decide, prepared: pr.status, aspec: { status: r.status, conflicts: r.conflicts.map((c) => `${c.case}${c.rule ? ` ${c.rule}` : ''}`), lost: aLost }, git: { code: g.code, asked: gAsked, lost: gLost } });
    }
    measure(X, 'TC-E58-13 scenarios', rows);
    measure(X, 'TC-E58-13 summary', { scenarios: scs.length, needDecision: scs.filter((s) => s.decide).length, askedAspec, askedGit, silentAspec, silentGit, lostAspec, lostGit });
    note(X, `TC-E58-13: on 30 scenarios (both tickets prepared, ${scs.filter((s) => s.decide).length} need a decision), aspec rebase stopped in ${askedAspec} and git rebase with the semantic driver in ${askedGit}; scenarios that need a decision but merged silently: aspec ${silentAspec}, git ${silentGit}; scenarios that need no decision but lost or altered a branch change: aspec ${lostAspec}, git ${lostGit}.`);
    note(X, `KILL-CRITERION (E-58): ${silentAspec === 0 && lostAspec === 0 ? 'not met' : 'MET'} — false A4 (a decision merged silently): ${silentAspec}; lost changes: ${lostAspec} (30 scenarios). ${silentAspec ? 'See the TC-E58-13 rows with decide=true and no aspec conflict.' : ''}`);
    expect(askedAspec).toBeLessThanOrEqual(askedGit);
  }, 900_000);

  it('TC-E58-14 branch with 40 commits and a target 200 commits ahead: time and memory', async () => {
    const sb = GitSandbox.create(filesOf(B));
    boxes.push(sb);
    let cur = B;
    sb.git(['checkout', '-q', '-b', 'feature/LB-123-big']);
    const r1 = rng(14);
    for (let i = 0; i < 40; i++) {
      const next = (await randomEdits(cur, r1, 1, ['add-field', 'field-keyword', 'add-param', 'op-description', 'add-response', 'example-record', 'new-endpoint'], `b${i}_`)).state;
      sb.commit({ files: commitFiles(cur, next), message: `LB-123 step ${i}` });
      cur = next;
    }
    sb.checkout('main');
    let tcur = B;
    for (let i = 0; i < 200; i++) {
      const next = cloneState(tcur);
      editInPlace(next, `paths/v1/other/t${i}/getApiV1OtherT${i}.yaml`, () => ({ 'x-aspec-route': `GET /api/v1/other/t${i}`, responses: { '200': { description: `t${i}` } } }));
      if (i % 10 === 0) editInPlace(next, F.schedule, (v) => { v.properties[`t${i}`] = { type: 'string' }; });
      sb.commit({ files: commitFiles(tcur, next), message: `LB-${1000 + i} other` });
      tcur = next;
    }
    sb.checkout('feature/LB-123-big');
    const m0 = process.memoryUsage().rss;
    const t0 = performance.now();
    const r = await run(sb);
    const ms = performance.now() - t0;
    const m1 = process.memoryUsage().rss;
    expect(r.status).toBe('done');
    measure(X, 'TC-E58-14', { branchCommits: 40, targetAhead: 200, deltaOps: r.delta!.operations.length, ms: Math.round(ms), phases: Object.fromEntries(Object.entries(r.ms ?? {}).map(([k, v]) => [k, Math.round(v)])), rssDeltaMB: Math.round((m1 - m0) / 1e6), rssMB: Math.round(m1 / 1e6) });
    note(X, `TC-E58-14: a 40-commit branch (${r.delta!.operations.length} delta operations) onto a target 200 commits ahead rebased in ${Math.round(ms)} ms; the cost depends on the delta and the tree size, not on the number of commits (no per-commit replay).`);
  }, 600_000);
});
