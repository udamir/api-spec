import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYamlText } from 'yaml';
import {
  DirWorkspace, effectiveState, loadState, treeDigest, verify, migrateValidate, readChangelog, pendingOrder, applyPending, stateWrites,
} from '../../src/migrate/index.ts';
import { applyJob, canPublish, stuckPending, forbiddenMainCommits, gitRun, acquireApplyLock } from '../../src/migrate/ci.ts';
import { treeOfState, stateToFiles } from '../../src/change/state.ts';
import { runCheck } from '../../src/lint/check.ts';
import { bundleTree } from '../../src/bundle/bundle.ts';
import { measure, note, REPO_ROOT } from '../lib.ts';
import { mig } from '../E-63/fixture.ts';
import { MigRepo } from '../E-68/repo.ts';
import { Sim } from './sim.ts';

const E = 'E-69';
type C = [string, string, Record<string, unknown>];
const TEMPLATE = join(REPO_ROOT, 'templates/ci/migrations/gitlab-ci.yml');

/** Ten tickets; two of them change the same element (one realignment needs a person). */
const TEN: [string, C[]][] = [
  ['LB-201', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Symbol name' }]]],
  ['LB-202', [['c1', 'addEnumValue', { enum: 'SymbolGroupKind', value: 'indices' }]]],
  ['LB-203', [['c1', 'tightenField', { entity: 'Lp', field: 'name', set: { maxLength: 48 } }]]],
  ['LB-204', [['c1', 'addField', { entity: 'Schedule', field: 'region', schema: { type: 'string' } }], ['c2', 'setExample', { entity: 'Schedule', record: 'fxWeek', path: '/region', value: 'EU' }]]],
  ['LB-205', [['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/lps', ops: [{ setSummary: 'All LPs' }] }]]],
  ['LB-206', [['c1', 'setFieldDoc', { entity: 'CoreSymbol', field: 'name', description: 'Symbol display name' }]]],
  ['LB-207', [['c1', 'requireField', { view: 'CoreSymbol/read', field: 'updatedAt' }]]],
  ['LB-208', [['c1', 'setInfo', { info: { description: 'Control plane API' } }]]],
  ['LB-209', [['c1', 'changeEndpoint', { endpoint: 'GET /api/v1/core/symbols', ops: [{ addParameter: { name: 'group', in: 'query', schema: { type: 'string' } } }] }]]],
  ['LB-210', [['c1', 'setFieldDoc', { entity: 'LpSymbol', field: 'markup', description: 'Markup in points' }]]],
];

describe('E-69 apply on merge in CI', () => {
  it('TC-E69-01 static checks of the GitLab template', () => {
    const t = parseYamlText(readFileSync(TEMPLATE, 'utf8'), { merge: true }) as Record<string, Record<string, unknown>>;
    for (const j of ['migrate:validate', 'migrate:preview', 'migrate:apply', 'migrate:verify', 'publish', 'migrate:realign', 'migrate:stuck', 'migrate:verify-full']) expect(t[j], j).toBeDefined();
    const apply = t['migrate:apply']!;
    expect(apply.resource_group).toBe('aspec-migrations-apply');
    expect(apply.interruptible).toBe(false);
    const rulesOf = (j: string) => JSON.stringify((t[j] as { rules: unknown[] }).rules);
    expect(rulesOf('migrate:apply')).toContain('!~ /^aspec: apply/');
    expect(rulesOf('publish')).toContain('=~ /^aspec: apply/');
    expect(rulesOf('migrate:verify')).toContain('=~ /^aspec: apply/');
    expect(rulesOf('migrate:validate')).toContain('merge_request_event');
    expect(rulesOf('migrate:preview')).toContain('merge_request_event');
    expect((t.publish as { needs: string[] }).needs).toEqual(['migrate:verify']);
    expect(JSON.stringify(apply.script)).toContain('ASPEC_BOT_TOKEN');
    expect(JSON.stringify(apply.script)).toContain('migrate apply --all-pending');
    expect(JSON.stringify(t['migrate:preview']!.script)).toContain('templates/ci/post-note.mjs');
    measure(E, 'template_jobs', Object.keys(t).filter((k) => k.includes(':') || k === 'publish').length);
  });

  it('TC-E69-02 strict alignment with 10 open MRs and the auto-realign job (approval kept when the change report is unchanged)', async () => {
    const sim = await Sim.create();
    try {
      for (const [t, c] of TEN) await sim.open(t, `ticket ${t}`, c);
      const t0 = performance.now();
      await sim.runStrict();
      const s = sim.stats('strict', performance.now() - t0);
      expect(s.landed).toBe(10);
      expect(s.textConflicts).toBe(0);
      expect(s.personConflicts).toBe(1);
      expect(s.botCommits).toBe(10);
      const ws = new DirWorkspace(sim.dir);
      expect((await verify(ws, { mode: 'last' })).ok).toBe(true);
      expect(readChangelog(ws).entries.length).toBe(11);
      measure(E, 'strict_10', s);
      note(E, `Strict alignment, 10 MRs: ${s.realigns} realignments (${s.autoRealigns} by the auto-realign job), ${s.personConflicts} conflict asked of a person (two tickets set the same description), ${s.approvalResets} approval resets and ${s.approvalsKept} approvals kept because the realigned change report was unchanged; ${s.textConflicts} text conflicts; merges are serial (${s.ticks} merge/apply rounds).`);
    } finally { sim.cleanup(); }
  }, 1_800_000);

  it('TC-E69-03 overlap alignment with a merge train: non-overlapping MRs land together, overlapping ones are realigned', async () => {
    const sim = await Sim.create();
    try {
      for (const [t, c] of TEN) await sim.open(t, `ticket ${t}`, c);
      const t0 = performance.now();
      await sim.runOverlap(5);
      const s = sim.stats('overlap', performance.now() - t0);
      expect(s.landed).toBe(10);
      expect(s.textConflicts).toBe(0);
      expect((await verify(new DirWorkspace(sim.dir), { mode: 'last' })).ok).toBe(true);
      measure(E, 'overlap_10', s);
      note(E, `Overlap alignment with trains of 5: ${s.ticks} trains, ${s.applyRuns} apply runs, ${s.realigns} realignments (vs serial strict mode), ${s.personConflicts} person conflicts; MRs that land without realignment land on a newer base than their reviewed preview (T2). In GitLab, a bot push to main during a train restarts the train (P6), which this simulation does not model: pending (live GitLab).`);
    } finally { sim.cleanup(); }
  }, 1_800_000);

  it('TC-E69-04 resource_group serialization: concurrent apply jobs never apply a migration twice', async () => {
    const repo = await MigRepo.create();
    try {
      for (const [i, [t, c]] of TEN.slice(0, 3).entries()) { repo.branch(`f${i}`, mig(t, `ticket ${t}`, c, '000001')); repo.merge(`f${i}`); }
      const hold = acquireApplyLock(repo.dir, 'other-runner')!;
      const blocked = await applyJob(repo.dir, { owner: 'second' });
      expect(blocked).toMatchObject({ ran: false });
      hold();
      const [a, b] = await Promise.all([applyJob(repo.dir, { owner: 'a' }), applyJob(repo.dir, { owner: 'b' })]);
      const ran = [a, b].filter((x) => x.ran && x.commits.length);
      expect(ran.length).toBe(1);
      const ws = new DirWorkspace(repo.dir);
      expect(readChangelog(ws).entries.map((e) => e.seq)).toEqual(['000001', '000002', '000003', '000004']);
      const again = await applyJob(repo.dir, { owner: 'c' });
      expect(again.reason).toBe('nothing pending');
    } finally { repo.cleanup(); }
  });

  it('TC-E69-05 the apply job pushes one bot commit per migration to the remote as aspec-bot (local bare remote)', async () => {
    const repo = await MigRepo.create();
    const remote = join(repo.dir, '..', 'remote.git');
    try {
      gitRun(repo.dir, ['init', '-q', '--bare', remote]);
      gitRun(repo.dir, ['push', '-q', remote, 'main']);
      for (const [i, [t, c]] of TEN.slice(0, 2).entries()) { repo.branch(`f${i}`, mig(t, `ticket ${t}`, c, '000001')); repo.merge(`f${i}`); }
      gitRun(repo.dir, ['push', '-q', remote, 'main']);
      const pushed: string[] = [];
      const r = await applyJob(repo.dir, { push: (sha) => { gitRun(repo.dir, ['push', '-q', remote, `${sha}:refs/heads/main`]); pushed.push(sha); } });
      expect(r.commits.length).toBe(2);
      expect(gitRun(repo.dir, ['--git-dir', remote, 'rev-parse', 'main']).stdout.trim()).toBe(pushed.at(-1));
      expect(gitRun(repo.dir, ['--git-dir', remote, 'log', '--format=%an', '-2', 'main']).stdout.trim().split('\n')).toEqual(['aspec-bot', 'aspec-bot']);
    } finally { repo.cleanup(); }
  });

  it.skip('TC-E69-05b push with a project access token to a protected main, signed bot commits, push rules for people (pending: no GitLab sandbox; the template pushes with ASPEC_BOT_TOKEN)', () => {});

  it('TC-E69-06 pipeline of the bot commit: verify --last, check and bundle pass; publishing only from materialized commits', async () => {
    const repo = await MigRepo.create();
    try {
      repo.branch('f1', mig('LB-301', 'one', TEN[3]![1], '000001'));
      repo.merge('f1');
      expect(canPublish(repo.dir)).toEqual({ ok: false, reason: 'not a bot commit' });
      const r = await applyJob(repo.dir, {});
      expect(r.commits.length).toBe(1);
      expect(canPublish(repo.dir)).toEqual({ ok: true, reason: 'materialized' });
      const msg = gitRun(repo.dir, ['log', '-1', '--format=%B']).stdout;
      expect(msg).toMatch(/^aspec: apply 000002 LB-301/);
      expect(msg).toContain('Aspec-Ticket: LB-301');
      const ws = new DirWorkspace(repo.dir);
      expect((await verify(ws, { mode: 'last' })).ok).toBe(true);
      const s = await loadState(ws);
      const tree = await treeOfState(s, ws.read('aspec.yaml')!);
      expect((await runCheck(tree)).findings.filter((f) => f.level === 'E')).toEqual([]);
      expect((await bundleTree(tree, { allof: 'merge' })).blocked).toBe(false);
      expect(readChangelog(ws).entries.at(-1)!.mergeCommit).toBe(repo.head('HEAD~1'));
    } finally { repo.cleanup(); }
  });

  it('TC-E69-07 failure of apply: the migration stays pending, the effective state fails for every MR, MI-016 after the timeout; reverting the merge commit before apply is safe (X6)', async () => {
    const repo = await MigRepo.create();
    try {
      // a migration that passed on its branch but fails at apply (a hand edit on main broke its precondition: L5/P11)
      repo.branch('f1', mig('LB-401', 'stale', [['c1', 'removeField', { entity: 'LpSymbol', field: 'markup', force: true }]], '000001'));
      repo.sb.commit({ message: 'admin hot edit', files: { 'api/model/LpSymbol/LpSymbol.yaml': readFileSync(join(repo.dir, 'api/model/LpSymbol/LpSymbol.yaml'), 'utf8').replace(/ {2}markup:\n(?: {4}.*\n)+/, '') } });
      repo.merge('f1');
      const r = await applyJob(repo.dir, {});
      expect(r.report!.stopped!.findings.map((f) => f.rule)).toEqual(['MI-003']);
      const ws = new DirWorkspace(repo.dir);
      expect(pendingOrder(ws).length).toBe(1);
      const eff = await effectiveState(ws);
      expect(eff.failures.length).toBe(1);
      const now = Number(gitRun(repo.dir, ['log', '-1', '--format=%ct']).stdout.trim()) * 1000;
      expect(stuckPending(repo.dir, now + 5 * 60_000)).toEqual([]);
      expect(stuckPending(repo.dir, now + 31 * 60_000).map((f) => f.rule)).toEqual(['MI-016']);
      expect(forbiddenMainCommits(repo.dir, 'HEAD~2..HEAD', 'api').map((x) => x.paths)).toEqual([['api/model/LpSymbol/LpSymbol.yaml']]);
      // runbook: revert the merge commit before apply → the pending file is gone, nothing was applied
      gitRun(repo.dir, ['revert', '--no-edit', '-m', '1', 'HEAD']);
      expect(pendingOrder(new DirWorkspace(repo.dir))).toEqual([]);
      expect((await applyJob(repo.dir, {})).reason).toBe('nothing pending');
      note(E, 'KILL-CRITERION: not met in simulation, open on GitLab: the bot apply is serialized (lock = resource_group, no double apply under concurrent jobs), crash-safe at every boundary (E-66 TC-05), deterministic (E-66), and a failing apply leaves main recoverable by the documented runbook; whether a bot may push to protected main (project access token, signed commits, pipeline loops) is an organizational and GitLab question that needs the live sandbox (TC-E69-05, TC-E69-11 pending).');
      note(E, 'P5 confirmed in simulation: an apply failure leaves the migration pending, the effective state of main cannot be computed, and every other MR\'s validation depends on it; the runbook (revert the merge commit before apply, X6) restores main; MI-016 fires from the merge time of the pending file once the timeout passes.');
    } finally { repo.cleanup(); }
  });

  it('TC-E69-08 effective state during the window: check and bundle are identical before and after the bot commit', async () => {
    const repo = await MigRepo.create();
    try {
      repo.branch('f1', mig('LB-501', 'window', TEN[3]![1], '000001'));
      repo.merge('f1');
      const ws = new DirWorkspace(repo.dir);
      const manifest = ws.read('aspec.yaml')!;
      const eff = await effectiveState(ws);
      const tEff = await treeOfState(eff.state, manifest);
      const before = { check: (await runCheck(tEff)).findings.map((f) => f.id).sort(), bundle: (await bundleTree(tEff, { allof: 'merge' })).text };
      await applyJob(repo.dir, {});
      const s = await loadState(new DirWorkspace(repo.dir));
      const tMat = await treeOfState(s, manifest);
      const after = { check: (await runCheck(tMat)).findings.map((f) => f.id).sort(), bundle: (await bundleTree(tMat, { allof: 'merge' })).text };
      expect(after).toEqual(before);
      expect(treeDigest(s)).toBe(treeDigest(eff.state));
      expect(stateWrites(eff.state, s).size).toBe(0);
      void stateToFiles;
    } finally { repo.cleanup(); }
  });

  it('TC-E69-09 a branch created while main has a pending migration (X4) validates against the effective state', async () => {
    const repo = await MigRepo.create();
    try {
      repo.branch('f1', mig('LB-601', 'first', TEN[1]![1], '000001'));
      repo.merge('f1');
      // before the apply job runs: a new branch names the pending migration as its base
      repo.branch('f2', mig('LB-602', 'second', TEN[2]![1], 'LB-601-first'));
      repo.checkout('f2');
      const ws = new DirWorkspace(repo.dir);
      const order = pendingOrder(ws);
      expect(order.length).toBe(2);
      const v = await migrateValidate(ws, { path: order.find((p) => p.includes('LB-602'))!, mainPending: ['LB-601-first'], rules: { check: false, breaking: false, examples: false } });
      expect(v.findings.filter((f) => f.rule === 'MI-004')).toEqual([]);
      repo.checkout('main');
    } finally { repo.cleanup(); }
  });

  it('TC-E69-10 first-parent merge order for each merge method: merge commit, semi-linear, fast-forward (X14)', async () => {
    for (const method of ['merge', 'semi-linear', 'ff'] as const) {
      const repo = await MigRepo.create();
      try {
        const tickets = ['LB-701', 'LB-702', 'LB-703'];
        for (const [i, t] of tickets.entries()) {
          repo.branch(`f${i}`, mig(t, `z${3 - i}`, TEN[i]![1], '000001'));
          if (method === 'merge') repo.merge(`f${i}`);
          else {
            if (method === 'semi-linear') repo.rebase(`f${i}`);
            repo.checkout('main');
            gitRun(repo.dir, method === 'ff' ? ['merge', '--ff', '--no-edit', `f${i}`] : ['merge', '--no-ff', '--no-edit', `f${i}`]);
          }
        }
        const order = pendingOrder(new DirWorkspace(repo.dir)).map((p) => p.split('/').pop()!.slice(0, 6));
        expect(order, method).toEqual(tickets);
        await applyPending(new DirWorkspace(repo.dir), { check: false });
        expect(readChangelog(new DirWorkspace(repo.dir)).entries.slice(1).map((e) => e.ticket), method).toEqual(tickets);
      } finally { repo.cleanup(); }
    }
    note(E, 'X14: first-parent merge order is read from git log --first-parent -m --diff-filter=A on migrations/pending; it gives the merge order for merge commits, semi-linear history and fast-forward merges (the pending names sort the other way in this test, so alphabetical order would be wrong).');
  });

  it.skip('TC-E69-11 live GitLab: merge train with 10 MRs, resource_group on shared runners, bot pipeline loops, approval reset on push (pending: no GitLab sandbox, like v1.8 E-29)', () => {});
});
