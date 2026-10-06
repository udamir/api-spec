import { beforeAll, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYamlText } from 'yaml';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { measure, note, REPO_ROOT } from '../lib.ts';
import { checkChange, checkTarget } from '../../src/workflow/check.ts';
import { stampInMemory } from '../../src/workflow/prepare.ts';
import type { ChangeContext } from '../../src/workflow/analysis.ts';
import type { Tree } from '../../src/layout/tree.ts';
import { applyPatchToText } from '../../src/txn/astPatch.ts';
import { rootContextForKind } from '../../src/oas/context.ts';
import { stateFromTree, stateToFiles, type Prim } from '../../src/change/state.ts';
import { CHANGE_RULES } from '../../src/lint/rules/change.ts';
import { runCli } from '../E-13/helpers.ts';
import { commitFiles, edit, filesAtRev, P, prepareIn, put, treeOf, valueOf, wideFiles, withRevisions, type Files } from '../E-54/wlib.ts';

const E = 'E-60';
const TK = { ticket: 'LB-123', source: 'option' as const };
const addDesc = (f: Files) => edit(edit(f, P.core, (v) => { v.properties.description = { type: 'string', maxLength: 512 }; return v; }), P.coreExamples, (v) => { v.eurusd.description = 'Euro'; return v; });

async function cc(head: Files | Tree, ctx: Partial<ChangeContext> & { base: Tree }, rules?: string[]) {
  const t = 'files' in head ? head as Tree : await treeOf(head as Files);
  const r = await checkChange(t, { ticket: TK, ...ctx }, { engine: 'none', ...(rules ? { rules } : {}) });
  return r.findings.filter((f) => f.rule.startsWith('CC-'));
}
const rulesOf = (fs: { rule: string }[]) => [...new Set(fs.map((f) => f.rule))].sort();
/** in-memory prepare against `base` (B = T) */
async function prepared(base: Files, head: Files, ticket = 'LB-123', config = {}): Promise<Files> {
  const r = await stampInMemory({ target: await treeOf(base), head: await treeOf(head), ticket, config });
  const out = { ...head };
  for (const [p, t] of r.files) out[p] = t;
  return out;
}
const fired: Record<string, string[]> = {};
const record = (tc: string, fs: { rule: string }[]) => { fired[tc] = rulesOf(fs); };

describe('E-60 change-control rules and CI', () => {
  let base: Files, bt: Tree, good: Files;
  beforeAll(async () => {
    base = await withRevisions(wideFiles(), { [P.core]: { revision: 6, changes: { '5': 'LB-88', '6': 'LB-101' } }, [P.schedule]: { revision: 2, changes: { '2': 'LB-90' } } });
    bt = await treeOf(base);
    good = await prepared(base, addDesc(base));
  }, 120_000);

  it('TC-E60-01 CC-001: no ticket, or an ID that does not match change.ticketPattern; --ticket clears it', async () => {
    const none = await cc(good, { base: bt, ticket: { source: 'none', problem: 'no-match', branch: 'feature/x' } }, ['CC-001']);
    const badId = await cc(good, { base: bt, ticket: { source: 'none', problem: 'pattern', candidate: 'lb-1' } }, ['CC-001']);
    expect(none.map((f) => f.message.template)).toEqual(['no-ticket']);
    expect(badId.map((f) => f.message.template)).toEqual(['pattern']);
    expect(none[0]!.remediation.command).toContain('--ticket');
    expect(await cc(good, { base: bt }, ['CC-001'])).toEqual([]);
    record('CC-001', none);
  });

  it('TC-E60-02 CC-002: a changed element without a stamp for the ticket; prepare clears it; formatting-only is not a change', async () => {
    const raw = addDesc(base);
    const f = await cc(raw, { base: bt }, ['CC-002']);
    expect(f.map((x) => (x.actual as { element: string }).element)).toEqual(expect.arrayContaining(['entity:CoreSymbol', 'operation:getApiV1CoreSymbol']));
    expect(f.every((x) => x.remediation.command?.startsWith('aspec prepare'))).toBe(true);
    expect(await cc(good, { base: bt }, ['CC-002'])).toEqual([]);
    const other = await prepared(base, addDesc(base), 'LB-999');
    expect((await cc(other, { base: bt }, ['CC-002'])).map((x) => x.message.template)).toContain('other-ticket');
    const fmt = { ...base, [P.core]: '# formatting only\n' + base[P.core] };
    expect(await cc(fmt, { base: bt }, ['CC-002'])).toEqual([]);
    record('CC-002', f);
  });

  it('TC-E60-03 CC-003: a stale stamp (the target stamped the same element); prepare against the new tip clears it', async () => {
    const sb = GitSandbox.create(base);
    try {
      sb.branch('feature/LB-123-desc', 'main', [{ files: commitFiles(base, addDesc(base)) }]);
      expect((await prepareIn(sb, { target: 'main' })).status).toBe('prepared');
      // another ticket lands a Schedule change, restamping the endpoints that embed Schedule
      sb.checkout('main');
      const m = filesAtRev(sb, 'main');
      sb.branch('feature/LB-90-s', 'main', [{ files: commitFiles(m, edit(m, P.schedule, (v) => { v.properties.name.description = 'Schedule name'; return v; })) }]);
      expect((await prepareIn(sb, { target: 'main' })).status).toBe('prepared');
      sb.checkout('main');
      sb.git(['merge', '--no-edit', 'feature/LB-90-s']);
      sb.checkout('feature/LB-123-desc');
      const c = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: 'main', head: 'HEAD' }));
      const stale = c.findings.filter((f) => f.rule === 'CC-003');
      expect(stale.map((f) => (f.actual as { element: string }).element)).toContain('operation:getApiV1CoreSymbol');
      expect(stale[0]!.remediation.command).toContain('aspec prepare');
      expect(c.findings.some((f) => f.rule === 'CC-011')).toBe(false);
      record('CC-003', stale);
      expect((await prepareIn(sb, { target: 'main' })).status).toBe('prepared');
      const c2 = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: 'main', head: 'HEAD' }));
      expect(c2.findings.filter((f) => f.rule.startsWith('CC-'))).toEqual([]);
    } finally { sb.cleanup(); }
  });

  it('TC-E60-04 CC-004: an unchanged element with a new stamp; prepare restores it', async () => {
    const hand = edit(good, P.lp, (v) => ({ ...v, 'x-aspec-rev': { revision: 1, changes: { '1': 'LB-123' } } }));
    const f = await cc(hand, { base: bt }, ['CC-004']);
    expect(f.map((x) => [x.message.template, x.location.file])).toEqual([['unchanged-stamped', P.lp]]);
    const fixed = await prepared(base, hand);
    expect(await cc(fixed, { base: bt }, ['CC-004'])).toEqual([]);
    record('CC-004', f);
  });

  it('TC-E60-05 CC-005: uses does not match the resolved entity revisions; the exported patch (and prepare) clear it', async () => {
    const wrong = edit(good, P.get, (v) => { v['x-aspec-rev'].uses = { CoreSymbol: 6 }; return v; });
    const t = await treeOf(wrong);
    const f = await cc(t, { base: bt }, ['CC-005']);
    expect(f.length).toBe(1);
    expect(f[0]!.expected).toEqual({ CoreSymbol: 7, Schedule: 2 });
    const patched = { ...wrong, [P.get]: applyPatchToText(wrong[P.get]!, rootContextForKind('operation'), f[0]!.remediation.patch!) };
    expect(await cc(patched, { base: bt }, ['CC-005'])).toEqual([]);
    // local rule: also without a change context
    const { runCheck } = await import('../../src/lint/check.ts');
    expect((await runCheck(await treeOf(wrong), { engine: 'none', rules: ['CC-005'] })).findings.length).toBe(1);
    record('CC-005', f);
  });

  it('TC-E60-06 CC-006: a breaking change to a baseline endpoint, with the aspec version command that clears it; removal without deprecation', async () => {
    const breaking = edit(base, P.coreCreate, (v) => { v.allOf[1].properties.name = { maxLength: 32 }; return v; });
    const head = await prepared(base, breaking);
    const f = await cc(head, { base: bt }, ['CC-006']);
    expect(f.map((x) => x.context?.operationId).sort()).toEqual(['postApiV1CoreSymbols', 'postApiV1CoreSymbolsClone', 'postApiV1CoreSymbolsImport']);
    expect(f.find((x) => x.context?.operationId === 'postApiV1CoreSymbols')!.remediation.command).toBe('aspec version postApiV1CoreSymbols');
    record('CC-006', f);
    // the command clears it (track R's versionEndpoint)
    const { versionEndpoint } = await import('../../src/entity/version.ts');
    const v = await versionEndpoint(stateFromTree(await treeOf(breaking)), f.map((x) => x.context!.operationId!), { baseline: stateFromTree(bt) });
    expect(v.ok).toBe(true);
    const versioned = stateToFiles(v.state, base['aspec.yaml']);
    const versionedPrepared = await prepared(base, versioned);
    const after = await cc(versionedPrepared, { base: bt });
    expect(after.filter((x) => x.rule === 'CC-006')).toEqual([]);
    measure(E, 'tc06VersionThenCheck', { versionedEndpoints: v.endpoints.map((e) => e.toOperationId), remainingCC: rulesOf(after) });
    // boundary: a non-breaking change is not CC-006; a removal without deprecation is
    expect(await cc(good, { base: bt }, ['CC-006'])).toEqual([]);
    const removed = { ...base };
    delete removed[P.del];
    expect((await cc(removed, { base: bt }, ['CC-006'])).map((x) => x.message.template)).toEqual(['removal']);
  });

  it('TC-E60-07 CC-007: a superseded endpoint does not resolve as in the baseline; aspec version (repair) restores it', async () => {
    const breaking = edit(base, P.coreCreate, (v) => { v.allOf[1].properties.name = { maxLength: 32 }; return v; });
    const { versionEndpoint } = await import('../../src/entity/version.ts');
    const v = await versionEndpoint(stateFromTree(await treeOf(breaking)), 'postApiV1CoreSymbols', { baseline: stateFromTree(bt) });
    let files = stateToFiles(v.state, base['aspec.yaml']);
    // somebody edits the deprecated v1 endpoint afterwards
    files = edit(files, P.post, (x) => { x.responses['400'].description = 'Invalid symbol'; return x; });
    const f = await cc(await prepared(base, files), { base: bt }, ['CC-007']);
    expect(f.map((x) => x.context?.operationId)).toEqual(['postApiV1CoreSymbols']);
    expect(f[0]!.remediation.command).toBe('aspec version postApiV1CoreSymbols --repair');
    record('CC-007', f);
    const r = await versionEndpoint(stateFromTree(await treeOf(files)), 'postApiV1CoreSymbols', { baseline: stateFromTree(bt) });
    const repaired = stateToFiles(r.state, base['aspec.yaml']);
    expect(await cc(await prepared(base, repaired), { base: bt }, ['CC-007'])).toEqual([]);
    expect(r.frozen.length + r.restored.length).toBeGreaterThan(0);
  });

  it('TC-E60-08 CC-008: one-sided, dangling and not-deprecated supersede links; the exported patches clear them', async () => {
    const v2 = 'api/paths/v2/core/symbols/getApiV2CoreSymbol.yaml';
    let f = put(base, v2, { ...valueOf(base, P.get), 'x-aspec-route': 'GET /api/v2/core/symbols/{symbol_id}' });
    f = edit(f, v2, (v) => { v.responses['200'].content['application/json'].schema.$ref = '../../../../model/CoreSymbol/views/read.yaml'; v.responses['404'].content['application/json'].schema.$ref = '../../../../shared/errors/CpError.yaml'; delete v['x-aspec-rev']; return v; });
    f = edit(f, P.get, (v) => ({ ...v, 'x-aspec-superseded-by': 'getApiV2CoreSymbol' }));
    const t = await treeOf(f);
    const fs = await cc(t, { base: bt }, ['CC-008']);
    expect(fs.map((x) => x.message.template).sort()).toEqual(['missing-back-link', 'not-deprecated']);
    record('CC-008', fs);
    let fixed = f;
    for (const x of fs) { const file = x.remediation.file ?? x.location.file!; fixed = { ...fixed, [file]: applyPatchToText(fixed[file]!, rootContextForKind('operation'), x.remediation.patch!) }; }
    expect(await cc(fixed, { base: bt }, ['CC-008'])).toEqual([]);
    const dangling = edit(base, P.get, (v) => ({ ...v, deprecated: true, 'x-aspec-superseded-by': 'nope' }));
    expect((await cc(dangling, { base: bt }, ['CC-008'])).map((x) => x.message.template)).toEqual(['dangling']);
  });

  it('TC-E60-09 CC-009: relation, uses and response links that point to nothing', async () => {
    let f = edit(good, P.core, (v) => { v.properties.scheduleId['x-aspec-relation'] = 'Calendar'; return v; });
    f = edit(f, P.get, (v) => { v['x-aspec-rev'].uses.Ghost = 1; v.responses['200'].links = { schedule: { operationId: 'getApiV1Ghost' } }; return v; });
    const fs = await cc(f, { base: bt }, ['CC-009']);
    expect(fs.map((x) => x.message.template).sort()).toEqual(['link-operation', 'relation', 'uses']);
    record('CC-009', fs);
    expect(await cc(good, { base: bt }, ['CC-009'])).toEqual([]);
  });

  it('TC-E60-10 CC-010: invalid record, view tightening a record violates, missing relation ID, added field in no record', async () => {
    const f1 = edit(base, P.coreExamples, (v) => { v.btcusd.priceDigits = 99; return v; });
    expect((await cc(f1, { base: bt }, ['CC-010'])).map((x) => x.message.template)).toEqual(expect.arrayContaining(['record-invalid']));
    const f2 = edit(base, P.coreExamples, (v) => { v.btcusd.priceDigits = 8; return v; }); // entity max 20, create/update views max 5
    const v2 = await cc(f2, { base: bt }, ['CC-010']);
    expect(v2.map((x) => (x.actual as { view: string }).view).sort()).toEqual(['CoreSymbolCreate', 'CoreSymbolUpdate']);
    const f3 = edit(base, P.coreExamples, (v) => { v.btcusd.scheduleId = 42; return v; });
    expect((await cc(f3, { base: bt }, ['CC-010'])).map((x) => x.message.template)).toEqual(['relation-id']);
    const f4 = await prepared(base, edit(base, P.core, (v) => { v.properties.description = { type: 'string' }; return v; }));
    const u = await cc(f4, { base: bt }, ['CC-010']);
    expect(u.map((x) => [x.message.template, x.actual])).toEqual([['field-uncovered', 'description']]);
    expect(await cc(good, { base: bt }, ['CC-010'])).toEqual([]);
    record('CC-010', [...u, ...v2]);
  });

  it('TC-E60-11 CC-011: the target changed an element the branch also changed; replaying the branch on the target clears it', async () => {
    const target = await prepared(base, edit(base, P.core, (v) => { v.properties.name.description = 'Unique name'; return v; }), 'LB-90');
    const tt = await treeOf(target);
    const f = await cc(good, { base: bt, target: tt }, ['CC-011']);
    expect(f.map((x) => x.actual)).toEqual([{ element: 'entity:CoreSymbol' }]);
    expect(f[0]!.remediation.command).toContain('aspec rebase');
    record('CC-011', f);
    // replay (what aspec rebase does, track R): the branch's edit on top of the target, prepared against it
    const replayed = await prepared(target, addDesc(target));
    expect(await cc(replayed, { base: tt, target: tt }, ['CC-011', 'CC-002', 'CC-003'])).toEqual([]);
    // identical change on both sides is not a clash (A3)
    expect(await cc(good, { base: bt, target: await treeOf(good) }, ['CC-011'])).toEqual([]);
  });

  it('TC-E60-12 CC-012: stamps of two tickets on one branch; allowed with change.allowMultiTicket', async () => {
    const two = await prepared(base, edit(addDesc(base), P.lp, (v) => { v.properties.name.description = 'LP'; return v; }));
    const mixed = edit(two, P.lp, (v) => { v['x-aspec-rev'].changes['1'] = 'LB-124'; return v; });
    const f = await cc(mixed, { base: bt }, ['CC-012']);
    expect(f.map((x) => x.actual)).toEqual([['LB-123', 'LB-124']]);
    record('CC-012', f);
    expect(await cc(mixed, { base: bt, config: { allowMultiTicket: true } }, ['CC-012'])).toEqual([]);
  });

  it('TC-E60-13 CC-013: a delta that does not reproduce HEAD is reported; the computed delta is exact', async () => {
    expect(await cc(good, { base: bt }, ['CC-013'])).toEqual([]);
    const lossy: Prim[] = [{ file: 'model/CoreSymbol/CoreSymbol.yaml', path: 'properties/description', op: 'add', after: { type: 'string' } }];
    const f = await cc(good, { base: bt, delta: lossy }, ['CC-013']);
    expect(f.map((x) => x.message.template)).toEqual(['delta-inexact']);
    record('CC-013', f);
  });

  it('TC-E60-14 CC-014: an unused entity fork and a successor identical to its predecessor (warnings)', async () => {
    let f = put(base, 'api/model/v2/CoreSymbol/CoreSymbol.yaml', { ...valueOf(base, P.core), 'x-aspec-rev': undefined });
    f = edit(f, 'api/model/v2/CoreSymbol/CoreSymbol.yaml', (v) => { delete v['x-aspec-rev']; v.properties.symbolGroup.$ref = '../../../shared/enums/SymbolGroupKind.yaml'; return v; });
    const v2 = 'api/paths/v2/lps/getApiV2Lps.yaml';
    f = put(f, v2, { ...valueOf(base, P.lps), 'x-aspec-route': 'GET /api/v2/lps', 'x-aspec-supersedes': 'getApiV1Lps' });
    f = edit(f, P.lps, (v) => ({ ...v, deprecated: true, 'x-aspec-superseded-by': 'getApiV2Lps' }));
    const fs = await cc(f, { base: bt }, ['CC-014']);
    expect(fs.map((x) => [x.level, x.message.template]).sort()).toEqual([['W', 'unneeded-version'], ['W', 'unused-fork']]);
    record('CC-014', fs);
  });

  it('TC-E60-15 hand-edited stamps (revision lowered, history rewritten, ticket replaced) are CC-004', async () => {
    const lowered = edit(good, P.core, (v) => { v['x-aspec-rev'] = { revision: 5, changes: { '5': 'LB-88' } }; return v; });
    const rewritten = edit(good, P.core, (v) => { v['x-aspec-rev'].changes['5'] = 'LB-999'; return v; });
    const dropped = edit(good, P.core, (v) => { delete v['x-aspec-rev'].changes['6']; return v; });
    const out: Record<string, string[]> = {};
    for (const [name, f] of Object.entries({ lowered, rewritten, dropped })) out[name] = (await cc(f, { base: bt }, ['CC-004'])).map((x) => x.message.template);
    expect(out).toEqual({ lowered: ['revision-lowered'], rewritten: ['history-rewritten'], dropped: ['history-rewritten'] });
  });

  it('TC-E60-16 CC rules with --target (merged-results pipeline) vs without (merge base only)', async () => {
    const sb = GitSandbox.create(base);
    try {
      sb.branch('feature/LB-2-b', 'main', [{ files: commitFiles(base, edit(base, P.core, (v) => { v.properties.quoteAsset.description = 'Quote asset'; return v; })) }]);
      expect((await prepareIn(sb, { target: 'main' })).status).toBe('prepared');
      const B = sb.head('main');
      // MR 1 on the same entity lands first
      sb.checkout('main');
      const m = filesAtRev(sb, 'main');
      sb.branch('feature/LB-1-a', 'main', [{ files: commitFiles(m, addDesc(m)) }]);
      expect((await prepareIn(sb, { target: 'main' })).status).toBe('prepared');
      sb.checkout('main');
      sb.git(['merge', '--no-edit', 'feature/LB-1-a']);
      sb.checkout('feature/LB-2-b');
      const withTarget = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: 'main', head: 'HEAD' }));
      const mergeBaseOnly = await withEnv(sb.env, () => checkTarget({ cwd: sb.dir, target: B, head: 'HEAD' }));
      const a = rulesOf(withTarget.findings.filter((f) => f.rule.startsWith('CC-')));
      const b = rulesOf(mergeBaseOnly.findings.filter((f) => f.rule.startsWith('CC-')));
      measure(E, 'tc16', { withTarget: a, mergeBaseOnly: b });
      expect(a).toEqual(expect.arrayContaining(['CC-003', 'CC-011']));
      expect(b).toEqual([]);
      note(E, 'TC-E60-16: against the merge base only, a branch whose entity was changed by an MR that landed after branching passes every CC rule; only with --target (the merged-results or train pipeline) do CC-003 and CC-011 see the moved target. The CI template must pass the real target SHA, as EMD §13.9 says.');
    } finally { sb.cleanup(); }
  });

  it('TC-E60-17 CI jobs of EMD §13.9 in the GitLab template (static checks)', () => {
    const raw = readFileSync(join(REPO_ROOT, 'templates/ci/entity/gitlab-ci.yml'), 'utf8');
    const tpl = parseYamlText(raw, { merge: true }) as Record<string, { script?: string[]; stage?: string; needs?: string[]; rules?: { if: string }[] }>;
    for (const j of ['change-control', 'delta', 'review', 'decision-gate']) expect(tpl[j], j).toBeDefined();
    expect(tpl['change-control']!.script!.join('\n')).toContain('$ASPEC check --strict --target "$ASPEC_TARGET_SHA"');
    expect(tpl.delta!.script!.join('\n')).toContain('delta --base');
    expect(tpl.review!.script!.join('\n')).toContain('review --base');
    expect(tpl['decision-gate']!.needs).toEqual(['review']);
    expect(tpl['decision-gate']!.script!.join('\n')).toContain('decision-gate.mjs --review review.json');
    for (const j of ['change-control', 'delta', 'review', 'decision-gate']) expect(tpl[j]!.rules![0]!.if).toContain('merge_request_event');
    expect(raw).toMatch(/merge trains/i);
  });

  it.skip('TC-E60-17b live GitLab merge train with the TC-E55-06 scenario (pending: no GitLab instance in this environment)', () => {});

  it('TC-E60-18 aspec rules CC-006 prints documentation', async () => {
    const r = await runCli(['rules', 'CC-006']);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^# CC-006 breaking-change/);
    expect(r.stdout).toContain('aspec version');
    const all = await runCli(['rules']);
    for (const x of CHANGE_RULES) expect(all.stdout).toContain(`${x.id}\t`);
  });

  it('TC-E60-19 one requirement, one rule family; every requirement has a failing fixture', () => {
    const req: Record<string, string[]> = {
      'ticket on every change': ['CC-001', 'CC-002', 'CC-003', 'CC-004', 'CC-012'],
      'all links updated': ['CC-005', 'CC-008', 'CC-009'],
      'no breaking changes in API': ['CC-006', 'CC-007'],
      'all examples updated': ['CC-010'],
    };
    const covered: Record<string, string[]> = {};
    for (const [r, rules] of Object.entries(req)) {
      covered[r] = rules.filter((x) => fired[x]?.includes(x));
      expect(covered[r], r).toEqual(rules);
    }
    measure(E, 'requirementCoverage', covered);
    expect(Object.keys(fired).sort()).toEqual(CHANGE_RULES.map((x) => x.id).filter((x) => x !== 'CC-015').sort());
  });
});
