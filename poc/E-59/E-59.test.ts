import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { measure, note, REPO_ROOT, tempDir, rmDir } from '../lib.ts';
import { baseState, edit, F, K } from '../E-56/fixture.ts';
import { commitFiles, filesOf, inSb, run, setup, stateOfRev } from '../E-58/scenario.ts';
import { GitSandbox } from '../../test/harness/gitSandbox.ts';
import type { TreeState } from '../../src/change/state.ts';
import { versionEndpoint } from '../../src/entity/version.ts';
import { apiContent, renderDelta } from '../../src/change/delta.ts';
import { rebaseAbort, rebaseContinue, rebaseLabel, rebaseResolve, rebaseStatus } from '../../src/change/rebase.ts';
import type { RebaseConflict } from '../../src/change/conflicts.ts';
import { takeSide } from '../../src/merge/render.ts';

const X = 'E-59';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const boxes: GitSandbox[] = [];
const dirs: string[] = [];
afterAll(() => { for (const b of boxes) b.cleanup(); for (const d of dirs) rmDir(d); });
let B: TreeState;
beforeAll(async () => { B = await baseState(); });

const desc = (s: TreeState, text: string) => edit(s, F.core, (v) => { v.properties.priceDigits.description = text; });
const delUpdate = (s: TreeState) => edit(edit(s, F.update, () => null), F.put, (v) => { v.requestBody.content['application/json'].schema.$ref = '../../../../model/CoreSymbol/views/create.yaml'; });

/** Scenario with two C1 conflicts: priceDigits description and the create view's priceDigits bound. */
function twoConflicts() {
  const H = edit(desc(B, 'Decimals'), F.create, (v) => { v.allOf[1].properties.priceDigits.maximum = 4; });
  const T = edit(desc(B, 'Precision'), F.create, (v) => { v.allOf[1].properties.priceDigits.maximum = 3; });
  const s = setup(B, H, T);
  boxes.push(s.sb);
  return s;
}

const valueAt = (s: TreeState, file: string, f: (v: Any) => unknown) => f(apiContent(s).files.get(file)?.value);

describe('E-59 conflict resolution in rebase', () => {
  it('TC-E59-01 rebase status in text, json and md: stable IDs, three values, classification per endpoint, next commands', async () => {
    const { sb } = twoConflicts();
    const r = await run(sb);
    expect(r.status).toBe('conflicts');
    const text = await inSb(sb, () => rebaseStatus(sb.dir, 'text'));
    const json = JSON.parse(await inSb(sb, () => rebaseStatus(sb.dir, 'json')));
    const md = await inSb(sb, () => rebaseStatus(sb.dir, 'md'));
    expect(json.open).toHaveLength(2);
    for (const c of json.open as RebaseConflict[]) {
      expect(c.id).toMatch(/^r[0-9a-f]{8}$/);
      expect(Object.keys(c.values).sort()).toEqual(['base', 'branch', 'target'].filter((k) => k in c.values).sort());
      expect(c.endpoints.length).toBeGreaterThan(0);
      for (const e of c.endpoints) expect(e.target ?? e.branch).toBeDefined();
      for (const out of [text, md]) { expect(out).toContain(c.id); expect(out).toContain(`aspec rebase resolve ${c.id} --take target`); }
    }
    expect(text).toContain('target: "Precision"');
    expect(md).toContain('## Rebase of feature/LB-123-x');
    measure(X, 'TC-E59-01 status (text)', text);
    await inSb(sb, () => rebaseAbort(sb.dir));
  });

  it('TC-E59-02 every conflict case of E-58 is resolved by one command', async () => {
    const results: Record<string, unknown> = {};
    // C1 with --take target, --take branch, --value-file
    for (const [how, expected] of [['target', 'Precision'], ['branch', 'Decimals'], ['value', 'Decimal places of the price']] as const) {
      const s = setup(B, desc(B, 'Decimals'), desc(B, 'Precision'));
      boxes.push(s.sb);
      const r = await run(s.sb);
      const c = r.conflicts[0]!;
      let d: Parameters<typeof rebaseResolve>[2] = { take: how as 'target' };
      if (how === 'value') { const dir = tempDir(); dirs.push(dir); const f = join(dir, 'v.yaml'); writeFileSync(f, 'Decimal places of the price\n'); d = { valueFile: f }; }
      if (how === 'branch') d = { take: 'branch' };
      expect((await inSb(s.sb, () => rebaseResolve(s.sb.dir, c.id, d, 'dev'))).ok).toBe(true);
      const r2 = await inSb(s.sb, () => rebaseContinue(s.sb.dir));
      expect(r2.status).toBe('done');
      expect(valueAt(await stateOfRev(s.sb, 'HEAD'), F.core, (v) => v.properties.priceDigits.description)).toBe(expected);
      results[`C1 ${how}`] = 'done';
    }
    // C2: view deleted on the target, changed on the branch: --take target keeps the deletion
    {
      const s = setup(B, edit(B, F.update, (v) => { v.allOf[1].properties.priceDigits.maximum = 4; }), delUpdate(B));
      boxes.push(s.sb);
      const r = await run(s.sb);
      const c = r.conflicts.find((x) => x.case === 'C2')!;
      expect((await inSb(s.sb, () => rebaseResolve(s.sb.dir, c.id, { take: 'target' }))).ok).toBe(true);
      const r2 = await inSb(s.sb, () => rebaseContinue(s.sb.dir));
      expect(r2.status).toBe('done');
      expect(apiContent(await stateOfRev(s.sb, 'HEAD')).files.has(F.update)).toBe(false);
      results['C2 target'] = 'done';
    }
    // C3: --take existing (E-58 TC-08) and --take target (drop the intent and its edits)
    {
      const V = (await versionEndpoint(B, K.get, {})).state;
      const s = setup(B, edit(V, 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml', (v) => { v.summary = 'mine'; }), edit(V, 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml', (v) => { v.summary = 'theirs'; }));
      boxes.push(s.sb);
      const r = await run(s.sb);
      const c = r.conflicts.find((x) => x.case === 'C3')!;
      expect((await inSb(s.sb, () => rebaseResolve(s.sb.dir, c.id, { take: 'target' }))).ok).toBe(true);
      const r2 = await inSb(s.sb, () => rebaseContinue(s.sb.dir));
      expect(r2.status).toBe('done');
      expect(valueAt(await stateOfRev(s.sb, 'HEAD'), 'paths/v2/core/symbols/getApiV2CoreSymbol.yaml', (v) => v.summary)).toBe('theirs');
      results['C3 target'] = 'done';
    }
    // C4: --take target (the view goes back to the target's required list)
    {
      const T = edit(edit(edit(edit(B, F.core, (v) => { delete v.properties.volumeDigits; }), F.read, (v) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'volumeDigits'); }), F.create, (v) => { v.allOf[1].required = v.allOf[1].required.filter((x: string) => x !== 'volumeDigits'); }), F.summary, (v) => { delete v.allOf[1].properties.volumeDigits; });
      const H = edit(B, F.update, (v) => { v.allOf[1].required = ['volumeDigits']; });
      const s = setup(B, H, T);
      boxes.push(s.sb);
      const r = await run(s.sb);
      const c4 = r.conflicts.filter((x) => x.case === 'C4');
      expect(c4.length).toBeGreaterThan(0);
      for (const c of c4) expect((await inSb(s.sb, () => rebaseResolve(s.sb.dir, c.id, { take: 'target' }))).ok).toBe(true);
      // the in-place breaking change to PUT (C5) disappears with the C4 resolution; the replay re-evaluates it
      const r2 = await inSb(s.sb, () => rebaseContinue(s.sb.dir));
      expect(r2.status, JSON.stringify(r2.conflicts.filter((x) => x.state === 'open'))).toBe('done');
      results['C4 target'] = c4.map((c) => c.rule);
    }
    // C5: --version (E-58 TC-10)
    {
      const s = setup(B, edit(B, 'model/Lp/views/create.yaml', (v) => { v.allOf[1].required.push('enabled'); }), edit(B, F.schedule, (v) => { v.properties.weekend = { type: 'boolean' }; }));
      boxes.push(s.sb);
      s.sb.git(['tag', 'release-2', 'main']);
      const r = await run(s.sb, { baseline: 'release-2' });
      const c = r.conflicts.find((x) => x.case === 'C5')!;
      expect((await inSb(s.sb, () => rebaseResolve(s.sb.dir, c.id, { version: true }))).ok).toBe(true);
      expect((await inSb(s.sb, () => rebaseContinue(s.sb.dir))).status).toBe('done');
      results['C5 version'] = 'done';
    }
    measure(X, 'TC-E59-02 resolutions', results);
    note(X, 'Acceptance (E-59): every conflict case C1-C5 was resolved with one command each (resolve --take target|branch|existing, --value-file, --version) followed by --continue; no YAML was edited by hand.');
  });

  it('TC-E59-03 --continue after partial resolution; --abort restores the branch exactly', async () => {
    const { sb, branch } = twoConflicts();
    const head = sb.head();
    const before = filesOf(await stateOfRev(sb, 'HEAD'));
    const r = await run(sb);
    expect(r.conflicts).toHaveLength(2);
    const [a, b] = r.conflicts;
    await inSb(sb, () => rebaseResolve(sb.dir, a!.id, { take: 'branch' }));
    const r2 = await inSb(sb, () => rebaseContinue(sb.dir));
    expect(r2.status).toBe('conflicts');
    expect(r2.conflicts.filter((c) => c.state === 'open').map((c) => c.id)).toEqual([b!.id]);
    expect(r2.conflicts.find((c) => c.id === a!.id)!.state).toBe('resolved');
    expect(r2.entries.find((e) => e.conflict === a!.id)!.case).toBe('resolved');
    expect(await inSb(sb, () => rebaseAbort(sb.dir))).toBe(true);
    expect(sb.head()).toBe(head);
    expect(sb.git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim()).toBe(branch);
    expect(filesOf(await stateOfRev(sb, 'HEAD'))).toEqual(before);
    expect(sb.status()).toBe('');
    expect(sb.git(['worktree', 'list']).stdout.trim().split('\n')).toHaveLength(1);
    expect(existsSync(join(sb.gitDir(), 'aspec-rebase'))).toBe(false);
  });

  it('TC-E59-04 conflict blocks in the working files are edited and read back by --continue', async () => {
    const { sb } = twoConflicts();
    const r = await run(sb);
    const wt = (sb.git(['worktree', 'list', '--porcelain']).stdout.match(/^worktree (.+)$/gm) ?? [])[1]!.slice('worktree '.length);
    const p = join(wt, 'api', F.core);
    const text = readFileSync(p, 'utf8');
    expect(text).toMatch(/^<<<<<<< target$/m);
    expect(text).toMatch(/^>>>>>>> branch$/m);
    // "IDE" edit: take the branch side of the block in the entity file; resolve the view conflict by command
    writeFileSync(p, takeSide(text, 'incoming'));
    const vc = r.conflicts.find((c) => c.file === F.create)!;
    await inSb(sb, () => rebaseResolve(sb.dir, vc.id, { take: 'target' }));
    const r2 = await inSb(sb, () => rebaseContinue(sb.dir, { by: 'ide' }));
    expect(r2.status).toBe('done');
    const res = await stateOfRev(sb, 'HEAD');
    expect(valueAt(res, F.core, (v) => v.properties.priceDigits.description)).toBe('Decimals');
    expect(valueAt(res, F.create, (v) => v.allOf[1].properties.priceDigits.maximum)).toBe(3);
    expect(sb.git(['log', '-1', '--format=%B']).stdout).toMatch(/Aspec-Resolution: r[0-9a-f]{8}=value by ide/);
  });
  it.todo('TC-E59-04 (manual) the same conflict blocks resolved in an IDE merge editor (VS Code, IntelliJ) and read back by --continue');

  it('TC-E59-05 conflict IDs are unchanged after --abort and a new rebase', async () => {
    const { sb } = twoConflicts();
    const r1 = await run(sb);
    await inSb(sb, () => rebaseAbort(sb.dir));
    const r2 = await run(sb);
    expect(r2.conflicts.map((c) => c.id)).toEqual(r1.conflicts.map((c) => c.id));
    await inSb(sb, () => rebaseAbort(sb.dir));
  });

  it('TC-E59-06 a resolution that breaks a rule (loosens an entity constraint, ME-004) is refused with the finding', async () => {
    const { sb } = twoConflicts();
    const r = await run(sb);
    const c = r.conflicts.find((x) => x.file === F.create)!;
    const res = await inSb(sb, () => rebaseResolve(sb.dir, c.id, { value: 25 }));
    expect(res.ok).toBe(false);
    expect(res.problems!.map((p) => p.rule)).toContain('ME-004');
    expect((await inSb(sb, () => rebaseResolve(sb.dir, c.id, { value: 5 }))).ok).toBe(true);
    await inSb(sb, () => rebaseAbort(sb.dir));
  });

  it('TC-E59-07 scripted agent resolves from the ticket text; an undecidable conflict gets needs-decision and the person\'s answer is applied', async () => {
    const { sb } = twoConflicts();
    const r = await run(sb);
    const ticket = 'LB-123: Use the wording "Decimals" for priceDigits in the API documentation.';
    // reference agent: decides a conflict only when the ticket text names the element and the branch value
    const decide = (c: RebaseConflict) => typeof c.values.branch === 'string' && ticket.includes(String(c.values.branch)) && ticket.includes(String(c.path?.split('/')[1])) ? 'branch' : undefined;
    let escalated = 0;
    for (const c of r.conflicts) {
      const d = decide(c);
      if (d) expect((await inSb(sb, () => rebaseResolve(sb.dir, c.id, { take: 'branch' }, 'agent'))).ok).toBe(true);
      else { expect(await inSb(sb, () => rebaseLabel(sb.dir, c.id, 'needs-decision'))).toBe(true); escalated++; }
    }
    expect(escalated).toBe(1);
    const st = JSON.parse(await inSb(sb, () => rebaseStatus(sb.dir, 'json')));
    const open = st.open as RebaseConflict[];
    expect(open[0]!.labels).toEqual(['needs-decision']);
    // the person answers
    expect((await inSb(sb, () => rebaseResolve(sb.dir, open[0]!.id, { value: 4 }, 'alice'))).ok).toBe(true);
    const r2 = await inSb(sb, () => rebaseContinue(sb.dir));
    expect(r2.status).toBe('done');
    const body = sb.git(['log', '-1', '--format=%B']).stdout;
    expect(body).toMatch(/=branch by agent/);
    expect(body).toMatch(/=value by alice/);
    measure(X, 'TC-E59-07', { decidedByAgent: r.conflicts.length - escalated, escalated });
  });
  it.skip('TC-E59-07 live agent run (claude -p) on the same conflicts (pending: no model endpoint for claude -p)', () => {});

  it('TC-E59-08 resolutions are recorded in the delta and the commit trailer; review lists who decided', async () => {
    const { sb } = twoConflicts();
    const r = await run(sb);
    await inSb(sb, () => rebaseResolve(sb.dir, r.conflicts[0]!.id, { take: 'branch' }, 'alice'));
    await inSb(sb, () => rebaseResolve(sb.dir, r.conflicts[1]!.id, { take: 'target' }, 'bob'));
    const r2 = await inSb(sb, () => rebaseContinue(sb.dir));
    expect(r2.status).toBe('done');
    const resolved = r2.delta!.operations.filter((o) => o.resolution);
    expect(resolved.map((o) => [o.resolution!.decision, o.resolution!.by]).sort()).toEqual([['branch', 'alice'], ['target', 'bob']]);
    const md = renderDelta(r2.delta!, 'md');
    expect(md).toContain('[resolved branch by alice]');
    expect(md).toContain('[resolved target by bob]');
    const body = sb.git(['log', '-1', '--format=%B']).stdout;
    expect(body.match(/^Aspec-Resolution: /gm)).toHaveLength(2);
    const saved = JSON.parse(readFileSync(join(sb.gitDir(), 'aspec-delta-LB-123.json'), 'utf8'));
    expect(saved.operations.filter((o: Any) => o.resolution)).toHaveLength(2);
  });

  it('TC-E59-09 crash during --continue at every boundary: the branch is unchanged or fully rebased, and --continue finishes', async () => {
    const boundaries = ['rebase:replayed', 'rebase:written', 'rebase:committed', 'rebase:ref-updated'];
    const outcomes: Record<string, unknown> = {};
    let reference: string | undefined;
    for (const at of boundaries) {
      const { sb, branch } = twoConflicts();
      const old = sb.head();
      const r = await run(sb);
      for (const c of r.conflicts) await inSb(sb, () => rebaseResolve(sb.dir, c.id, { take: 'branch' }));
      const child = await new Promise<{ paused?: string; code: number | null }>((resolve) => {
        const p = spawn(process.execPath, ['--import', 'tsx', join(REPO_ROOT, 'poc/E-59/continueChild.ts'), sb.dir], { cwd: REPO_ROOT, env: { ...sb.env, ASPEC_PAUSE_AT: at }, stdio: ['ignore', 'pipe', 'pipe'] });
        let err = '';
        let paused: string | undefined;
        const timer = setTimeout(() => p.kill('SIGKILL'), 120_000);
        p.stderr.on('data', (d) => { err += d; const m = /ASPEC_PAUSED (\S+)/.exec(err); if (m && !paused) { paused = m[1]; p.kill('SIGKILL'); } });
        p.on('close', (code) => { clearTimeout(timer); resolve({ code, ...(paused ? { paused } : {}) }); });
      });
      expect(child.paused).toBe(at);
      const atRef = sb.git(['rev-parse', `refs/heads/${branch}`]).stdout.trim();
      const state = atRef === old ? 'unchanged' : 'rebased';
      if (at !== 'rebase:ref-updated') expect(state).toBe('unchanged');
      const r2 = await inSb(sb, () => rebaseContinue(sb.dir));
      expect(r2.status).toBe('done');
      const tree = sb.git(['rev-parse', 'HEAD^{tree}']).stdout.trim();
      reference ??= tree;
      expect(tree).toBe(reference);
      expect(sb.status()).toBe('');
      expect(sb.git(['worktree', 'list']).stdout.trim().split('\n')).toHaveLength(1);
      outcomes[at] = { branchAfterCrash: state, continued: r2.status };
    }
    measure(X, 'TC-E59-09 crash boundaries', outcomes);
  }, 600_000);
});

void commitFiles;
