import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { initRepoFiles } from '../../src/vcs/install.ts';
import { prepareIde, restoreStages } from '../../src/merge/ide.ts';
import { note } from '../lib.ts';

const P = 'api/operations/v1GetOrder/schemas/V1GetOrderResponse.yaml';
const S = (v: unknown) => serializeValue(v, 'Schema');
const base = { type: 'object', required: ['id'], properties: { id: { type: 'string' }, status: { type: 'string', maxLength: 10 }, total: { type: 'number' } } };
const cur = { ...base, description: 'Current description', properties: { ...base.properties, status: { type: 'string', maxLength: 20 }, a: { type: 'string' } } };
const inc = { ...base, properties: { ...base.properties, status: { type: 'string', maxLength: 30 }, b: { type: 'string' }, total: { type: 'number', minimum: 0 } } };

let driver = '';
const sandboxes: GitSandbox[] = [];
beforeAll(async () => { driver = await (await import('../../build.mjs')).buildMergeDriver(); });
afterAll(() => {
  for (const s of sandboxes) s.cleanup();
  note('E-22', 'Stage rewriting uses only hash-object -w and update-index --index-info (HLD §6.7 write list); stages are computed with the same policy-parametric engine as the markers, so stage 1/2/3 differ exactly at the open conflicts.');
  note('E-22', 'TC-E22-05 (IntelliJ / VS Code merge dialogs) is a manual check; screenshots are to be attached to poc/results when run on a workstation.');
});

async function conflicted(op: 'merge' | 'rebase', extra: Record<string, string | null> = {}, extraInc: Record<string, string | null> = {}) {
  const s = GitSandbox.create({ [P]: S(base), 'api/shared/types/Gone.yaml': S({ type: 'string' }) });
  sandboxes.push(s);
  initRepoFiles(s.dir, { root: 'api' });
  s.git(['add', '-A']);
  s.commit({ message: 'init' });
  await s.install({ driverPath: driver });
  s.branch('feat', 'main', [{ files: { [P]: S(cur), ...extra } }]);
  s.branch('upstream', 'main', [{ files: { [P]: S(inc), ...extraInc } }]);
  const r = op === 'merge'
    ? (s.checkout('feat'), await s.run({ op: 'merge', branch: 'upstream' }))
    : await s.run({ op: 'rebase', onto: 'upstream', backend: 'merge', branch: 'feat' });
  expect(r.code).toBe(1);
  return s;
}
const v = (t: string | undefined) => toValue(parseYaml(t!)) as { description?: string; properties: Record<string, any> };

describe('E-22 IDE stage rewriting', () => {
  it('TC-E22-01 conflicted merge with 2 automatic merges and 1 conflict; --prepare-ide rewrites stages 1/2/3; working file unchanged', async () => {
    const s = await conflicted('merge');
    const work = s.read(P);
    const before = s.lsFilesStage().filter((e) => e.path === P);
    const r = await withEnv(s.env, () => prepareIde(s.dir));
    expect(r.rewritten).toEqual([P]);
    expect(s.read(P)).toBe(work);
    const after = s.lsFilesStage().filter((e) => e.path === P);
    expect(after.map((e) => e.stage)).toEqual([1, 2, 3]);
    for (const k of [0, 1, 2]) expect(after[k]!.sha).not.toBe(before[k]!.sha);
    const [s1, s2, s3] = [v(s.showStage(1, P)), v(s.showStage(2, P)), v(s.showStage(3, P))];
    // automatic parts in every stage: description (current), properties a and b, minimum on total
    for (const x of [s1, s2, s3]) {
      expect(x.description).toBe('Current description');
      expect(Object.keys(x.properties)).toEqual(['id', 'status', 'total', 'a', 'b']);
      expect(x.properties.total.minimum).toBe(0);
    }
    expect([s1.properties.status.maxLength, s2.properties.status.maxLength, s3.properties.status.maxLength]).toEqual([10, 20, 30]);
  });

  it('TC-E22-02 same during a rebase: stages placed by position (stage 2 = %A = incoming)', async () => {
    const s = await conflicted('rebase');
    await withEnv(s.env, () => prepareIde(s.dir));
    expect(v(s.showStage(2, P)).properties.status.maxLength).toBe(30); // upstream = %A
    expect(v(s.showStage(3, P)).properties.status.maxLength).toBe(20); // replayed commit = current = %B
    expect(v(s.showStage(1, P)).properties.status.maxLength).toBe(10);
  });

  it('TC-E22-03 add/add and modify/delete files are left as git staged them', async () => {
    const N = 'api/shared/types/New.yaml';
    const bigA = S({ type: 'object', description: 'A new money type added on the feature branch', properties: { amount: { type: 'string', pattern: '^[0-9]+$' }, currency: { type: 'string', minLength: 3, maxLength: 3 } } });
    const bigB = S({ type: 'integer', description: 'Something else entirely, added upstream', minimum: 0, maximum: 1000000, multipleOf: 5 });
    const s = await conflicted('merge', { [N]: bigA, 'api/shared/types/Gone.yaml': null }, { [N]: bigB, 'api/shared/types/Gone.yaml': S({ type: 'string', format: 'uuid' }) });
    const before = s.lsFilesStage().filter((e) => e.path !== P);
    const r = await withEnv(s.env, () => prepareIde(s.dir));
    expect(r.rewritten).toEqual([P]);
    expect(r.skipped.map((x) => x.path).sort()).toEqual(['api/shared/types/Gone.yaml', N]);
    expect(s.lsFilesStage().filter((e) => e.path !== P)).toEqual(before);
  });

  it('TC-E22-04 --restore-stages: git ls-files -s identical to before', async () => {
    const s = await conflicted('merge');
    const before = s.lsFilesStageText();
    await withEnv(s.env, () => prepareIde(s.dir));
    expect(s.lsFilesStageText()).not.toBe(before);
    const r = await withEnv(s.env, () => restoreStages(s.dir));
    expect(r.rewritten).toEqual([P]);
    expect(s.lsFilesStageText()).toBe(before);
  });

  it.skip('TC-E22-05 IntelliJ and VS Code merge dialogs show only the real conflict (pending: manual check with screenshots on a workstation; no IDE in this environment)', () => {});
});
