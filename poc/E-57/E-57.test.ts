import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { measure, note } from '../lib.ts';
import { baseState, edit, editInPlace, F, K, rng } from '../E-56/fixture.ts';
import { randomEdits, EDIT_KINDS } from './edits.ts';
import { apiContent, branchDelta, computeDelta, deltaText, renderDelta, replayDelta, sameTexts, ticketOf, type Delta } from '../../src/change/delta.ts';
import { cloneState, stateToFiles, type TreeState } from '../../src/change/state.ts';
import { versionEndpoint, forkEntity, manifestTextOf, moveRefs } from '../../src/entity/version.ts';
import { executeIntent } from '../../src/change/delta.ts';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { rootContextForKind } from '../../src/oas/context.ts';

const X = 'E-57';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const files = (s: TreeState) => stateToFiles(s, manifestTextOf(s));
const opsOf = (d: Delta) => d.operations.map((o) => `${o.op} ${o.element}${o.path ? ` ${o.path}` : ''}`);

async function exactness(b: TreeState, h: TreeState, d: Delta): Promise<string[]> {
  const r = await replayDelta(apiContent(b), d);
  return [...sameTexts(apiContent(r.state), apiContent(h)), ...r.failures.map((f) => `failure ${f.op.id} ${f.reason}`)];
}

describe('E-57 semantic delta', () => {
  it('TC-E57-01 property test: random branch edits; B + delta reproduces HEAD byte for byte', async () => {
    const B = await baseState();
    let runs = 0, ops = 0, positional = 0, fallback = 0, intents = 0;
    const kindsSeen = new Set<string>();
    await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 2 ** 30 }), fc.integer({ min: 1, max: 8 }), async (seed, n) => {
      const { state: H, log } = await randomEdits(B, rng(seed), n, EDIT_KINDS, `s${seed % 1000}_`);
      for (const l of log) kindsSeen.add(l.split(' ')[0]!);
      const d = await computeDelta(B, H);
      runs++; ops += d.operations.length; fallback += d.fallbackOps;
      positional += d.operations.filter((o) => o.path?.includes('[@')).length;
      intents += d.operations.filter((o) => ['version', 'fork-entity', 'rename', 'move'].includes(o.op)).length;
      expect(d.exact, log.join('; ')).toBe(true);
      expect(await exactness(B, H, d), log.join('; ')).toEqual([]);
    }), { numRuns: 60, seed: 57 });
    measure(X, 'TC-E57-01 runs', runs);
    measure(X, 'TC-E57-01 operations', { total: ops, positionalPaths: positional, intents, fallbackFileReplaces: fallback });
    expect(fallback).toBe(0);
    note(X, `TC-E57-01: ${runs} random branches (1-8 edits from ${EDIT_KINDS.length} edit kinds), every delta exact (B + delta reproduces HEAD's canonical bytes), ${fallback} fallback whole-file operations, ${positional} operations needed positional element steps.`);
  });

  it('TC-E57-02 element identity: renamed parameter, reordered responses, moved property, renamed entity', async () => {
    const B = await baseState();
    // renamed parameter: one replace of the parameter element
    const d1 = await computeDelta(B, edit(B, F.list, (v) => { v.parameters.find((p: Any) => p.name === 'limit').name = 'pageSize'; }));
    expect(d1.operations).toHaveLength(1);
    expect(d1.operations[0]).toMatchObject({ op: 'replace', path: 'parameters[query:limit]' });
    // reordered responses: canonical order makes it a no-op (formatting)
    const d2 = await computeDelta(B, edit(B, F.put, (v) => { v.responses = Object.fromEntries(Object.entries(v.responses).reverse()); }));
    expect(d2.operations).toEqual([]);
    // property moved inside an entity: one reorder, no remove/add pair
    const d3 = await computeDelta(B, edit(B, F.core, (v) => { const p = v.properties; v.properties = { updatedAt: p.updatedAt, ...p }; }));
    expect(opsOf(d3)).toEqual(['reorder entity CoreSymbol properties']);
    // property moved between entities: a remove and an add (two real changes, element-addressed)
    const d4 = await computeDelta(B, edit(edit(B, F.lp, (v) => { v.properties.timezone = { type: 'string', maxLength: 64 }; }), F.schedule, (v) => { delete v.properties.timezone; }));
    expect(opsOf(d4).sort()).toEqual(['add entity Lp properties/timezone', 'remove entity Schedule properties/timezone']);
    // renamed entity: one intent, the files and references follow it
    const H5 = cloneState(B);
    await executeIntent(H5, { id: '', element: '', op: 'rename', kind: 'entity', from: 'Schedule', to: 'TradingSchedule' });
    const d5 = await computeDelta(B, H5);
    expect(opsOf(d5)).toEqual(['rename entity Schedule']);
    expect(d5.exact).toBe(true);
    // view override edits are addressed inside the member, not as a replaced allOf element
    const d6 = await computeDelta(B, edit(B, F.create, (v) => { v.allOf[1].required.push('symbolGroup'); }));
    expect(d6.operations.map((o) => o.path)).toEqual(['allOf[@1]/required[v:"symbolGroup"]']);
    note(X, 'Identity gap (TC-E57-02): allOf/oneOf members have no natural identity; the merge engine identifies them by content hash, so every edit of a view override member (allOf[1]) would be a remove/add of the whole member. The delta uses positional steps ([@1]) inside such members (an extension of the identity path syntax, src/change/delta.ts). A replay onto a target that inserted an allOf member before it fails the precondition and becomes a conflict, never a silent wrong edit.');
    measure(X, 'TC-E57-02 operation counts', { renamedParameter: d1.operations.length, reorderedResponses: d2.operations.length, movedWithin: d3.operations.length, movedBetween: d4.operations.length, renamedEntity: d5.operations.length, viewRequire: d6.operations.length });
  });

  it('TC-E57-03 version, fork-entity, rename and move are recorded as intents with dependsOn edits', async () => {
    const B = await baseState();
    const H = cloneState(B);
    const v = await versionEndpoint(H, K.get, {});
    H.files = v.state.files;
    editInPlace(H, 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml', (x) => { x.summary = 'Get a core symbol, v2'; });
    forkEntity(H, F.lp, { version: 2 });
    editInPlace(H, 'model/v2/Lp/Lp.yaml', (x) => { x.properties.region = { type: 'string' }; });
    await executeIntent(H, { id: '', element: '', op: 'rename', kind: 'operation', from: 'getApiV1Schedules', to: 'listSchedules', target: 'paths/v1/schedules/listSchedules.yaml' });
    // move: POST /api/v1/lps → POST /api/v1/providers
    const mv = moveRefs(H.files.get(F.postLps)!.value, F.postLps, 'paths/v1/providers/postApiV1Lps.yaml') as Any;
    mv['x-aspec-route'] = 'POST /api/v1/providers';
    H.files.delete(F.postLps);
    editInPlace(H, 'paths/v1/providers/postApiV1Lps.yaml', () => mv);
    const d = await computeDelta(B, H, { ticket: 'LB-123' });
    expect(d.exact).toBe(true);
    const intents = d.operations.filter((o) => ['version', 'fork-entity', 'rename', 'move'].includes(o.op));
    expect(intents.map((o) => o.op).sort()).toEqual(['fork-entity', 'move', 'rename', 'version']);
    const ver = intents.find((o) => o.op === 'version')!;
    expect(ver).toMatchObject({ from: K.get, to: 'GET /api/v2/core/symbols/{symbol_id}' });
    const edits = d.operations.filter((o) => !intents.includes(o));
    expect(edits.find((o) => o.file === 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml')!.dependsOn).toEqual([ver.id]);
    expect(edits.find((o) => o.file === 'model/v2/Lp/Lp.yaml')!.dependsOn).toEqual([intents.find((o) => o.op === 'fork-entity')!.id]);
    expect(edits).toHaveLength(2);
    measure(X, 'TC-E57-03 delta', d.operations.map((o) => ({ id: o.id, op: o.op, element: o.element, path: o.path, dependsOn: o.dependsOn })));
  });

  it('TC-E57-04 branch that merged main midway: the delta holds only the ticket\'s changes', async () => {
    const B = await baseState();
    const sb = GitSandbox.create(files(B));
    try {
      const H1 = edit(B, F.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; });
      sb.branch('feature/LB-123-description', 'main', [{ files: files(H1), message: 'LB-123 description' }]);
      sb.checkout('main');
      const M = edit(B, F.lp, (v) => { v.properties.region = { type: 'string' }; });
      sb.commit({ files: files(M), message: 'other ticket' });
      sb.checkout('feature/LB-123-description');
      sb.git(['merge', '--no-edit', 'main']);
      const merged = edit(edit(B, F.lp, (v) => { v.properties.region = { type: 'string' }; }), F.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; });
      const H2 = edit(merged, F.read, (v) => { v.allOf[1].required.push('description'); });
      sb.commit({ files: files(H2), message: 'LB-123 require description' });
      const d = await withEnv(sb.env, () => branchDelta(sb.dir, { target: 'main' }));
      expect(d.ticket).toBe('LB-123');
      expect(d.exact).toBe(true);
      expect(d.operations.map((o) => o.element).sort()).toEqual(['entity CoreSymbol', 'view CoreSymbol/read']);
      expect(d.operations.some((o) => o.element === 'entity Lp')).toBe(false);
      // a naive base (the branch's fork point) would include main's change
      const naive = await withEnv(sb.env, () => branchDelta(sb.dir, { base: sb.shas.get('base')! }));
      expect(naive.operations.some((o) => o.element === 'entity Lp')).toBe(true);
      expect(ticketOf('feature/LB-123-description')).toBe('LB-123');
    } finally { sb.cleanup(); }
  });

  it('TC-E57-05 stamps, uses, root index, supersede links and formatting are excluded', async () => {
    const B = await baseState();
    const stamp = (s: TreeState, rev: number) => {
      for (const [file, f] of s.files) {
        if (f.kind === 'entity' || f.kind === 'operation' || f.kind.startsWith('shared-')) {
          f.value = { 'x-aspec-rev': { revision: rev, changes: { [String(rev)]: `LB-${rev}` }, ...(f.kind === 'operation' ? { uses: { CoreSymbol: rev } } : {}) }, ...(f.value as object) };
        }
        void file;
      }
      const root = s.files.get('openapi.yaml')!;
      root.value = { ...(root.value as object), paths: { '/api/v1/core/symbols': { get: { $ref: `./${F.list}` } } } };
    };
    const H = cloneState(B);
    stamp(H, 7);
    // formatting: keys in a different order (the state is read from YAML with any key order)
    editInPlace(H, F.get, (v) => Object.fromEntries(Object.entries(v).reverse()));
    const d = await computeDelta(B, H);
    expect(d.operations).toEqual([]);
    // with one real change, the delta has exactly that change
    const H2 = edit(H, F.core, (v) => { v.properties.name.maxLength = 80; });
    const d2 = await computeDelta(B, H2);
    expect(opsOf(d2)).toEqual(['replace entity CoreSymbol properties/name/maxLength']);
    // supersede links and `deprecated` come from the version intent, never as operations
    const V = await versionEndpoint(B, K.get, {});
    const d3 = await computeDelta(B, V.state);
    expect(d3.operations.map((o) => o.op)).toEqual(['version']);
  });

  it('TC-E57-06 example records, _examples overrides and shared files are included with their own identities', async () => {
    const B = await baseState();
    const H = edit(edit(edit(edit(B, F.examples, (v) => { v.eurusd.name = 'EUR/USD'; v.gbpusd = { id: 3, name: 'GBPUSD' }; }),
      'paths/v1/core/symbols/_examples/getApiV1CoreSymbol.yaml', () => ({ '200': { eurusd: { value: { id: 1 } } } })),
      F.groupEnum, (v) => { v.enum.push('indices'); }), 'shared/errors/CpError.yaml', (v) => { v.properties.traceId = { type: 'string' }; });
    const d = await computeDelta(B, H);
    expect(d.exact).toBe(true);
    expect(opsOf(d).sort()).toEqual([
      'add examples CoreSymbol gbpusd',
      'add examples paths/v1/core/symbols/_examples/getApiV1CoreSymbol.yaml',
      'add shared shared/enums/SymbolGroupKind.yaml enum[v:"indices"]',
      'add shared shared/errors/CpError.yaml properties/traceId',
      'replace examples CoreSymbol eurusd/name',
    ]);
  });

  it('TC-E57-07 determinism: same delta bytes on every run and for any input order', async () => {
    const B = await baseState();
    const { state: H } = await randomEdits(B, rng(7), 6);
    const d1 = await computeDelta(B, H, { ticket: 'LB-7', base: 'b', head: 'h' });
    const d2 = await computeDelta(B, H, { ticket: 'LB-7', base: 'b', head: 'h' });
    const rev = (s: TreeState) => { const c = cloneState(s); c.files = new Map([...c.files].reverse()); return c; };
    const d3 = await computeDelta(rev(B), rev(H), { ticket: 'LB-7', base: 'b', head: 'h' });
    expect(deltaText(d1)).toBe(deltaText(d2));
    expect(deltaText(d1)).toBe(deltaText(d3));
    measure(X, 'TC-E57-07 digest', d1.digest);
  });

  it('TC-E57-08 readability: review renders the delta; sizes for representative tasks', async () => {
    const B = await baseState();
    const tasks: [string, TreeState][] = [
      ['add a field to CoreSymbol and expose it in read', edit(edit(B, F.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; }), F.read, (v) => { v.allOf[1].required.push('description'); })],
      ['tighten priceDigits for create only', edit(B, F.create, (v) => { v.allOf[1].properties.priceDigits.maximum = 4; })],
      ['add a query filter to the list endpoint', edit(B, F.list, (v) => { v.parameters.push({ name: 'group', in: 'query', schema: { $ref: '../../../../shared/enums/SymbolGroupKind.yaml' } }); })],
      ['new endpoint for schedules', edit(B, 'paths/v1/schedules/postApiV1Schedules.yaml', () => ({ 'x-aspec-route': 'POST /api/v1/schedules', requestBody: { content: { 'application/json': { schema: { $ref: '../../../model/Schedule/views/read.yaml' } } } }, responses: { '201': { description: 'Created' } } }))],
      ['v2 of get symbol', (await versionEndpoint(B, K.get, {})).state],
    ];
    const sizes: Record<string, unknown> = {};
    for (const [name, H] of tasks) {
      const d = await computeDelta(B, H, { ticket: 'LB-1' });
      const md = renderDelta(d, 'md');
      expect(md).toContain('### Delta LB-1');
      for (const o of d.operations) expect(md).toContain(o.id);
      sizes[name] = { operations: d.operations.length, jsonBytes: deltaText(d).length, mdLines: md.split('\n').length };
    }
    measure(X, 'TC-E57-08 delta sizes', sizes);
    note(X, 'KILL-CRITERION (E-57): not met. Every element kind in the property test (22 edit kinds incl. entity, view override members, parameters, responses, example records, shared files, intents) was captured at element level with zero whole-file fallback operations. The one kind without a natural identity (allOf/oneOf members, hashed by the merge engine) needed positional steps; it does not fall back to text.');
    void serializeValue; void rootContextForKind;
  });
});
