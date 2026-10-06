/**
 * H6 bench T08: the merge-conflict task on both trees. A git sandbox with the bench tree and the aspec merge driver;
 * `main` and `feature` change the symbol name limit differently (in the entity, or in every copy); `git merge main`
 * on `feature` stops; the scripted reference runs `aspec merge`, resolves the decided conflict(s) with the branch's
 * value (`merge resolve --take current`) and closes the conflicts that only follow from it.
 */
import { join } from 'node:path';
import { GitSandbox, withEnv } from '../../test/harness/gitSandbox.ts';
import { initRepoFiles } from '../../src/vcs/install.ts';
import { runMerge } from '../../src/merge/tree.ts';
import { mergeResolve, mergeStatus } from '../../src/merge/resolve.ts';
import { runCheck } from '../../src/lint/check.ts';
import { loadTree } from '../../src/layout/tree.ts';
import { FsStore } from '../../src/store/store.ts';
import { Editor } from './editor.ts';
import { MERGE_TASK } from './tasks.ts';
import { fixtureOf, type Flow } from './run.ts';

export interface MergeRun {
  flow: Flow;
  gitMergeExit: number;
  /** conflicts aspec merge reports (all rules) */
  conflicts: number;
  /** value conflicts (MG-001 and other non-regression rules) */
  valueConflicts: number;
  /** MG-010 regressions reported while a conflict was open */
  regressions: number;
  groups: number;
  /** aspec commands of the reference solution (merge, resolves, status) */
  commands: number;
  resolvedValue: unknown[];
  openAfter: number;
  checkErrors: string[];
  ms: number;
}

/** Set the symbol name limit on one flow's tree (entity: the entity; copy: every copy). */
function setNameLimit(ed: Editor, flow: Flow, n: number): void {
  if (flow === 'entity') { ed.edit('model/CoreSymbol/CoreSymbol.yaml', (v) => { v.properties.name.maxLength = n; }); return; }
  for (const p of ed.list('paths/').filter((x) => x.includes('/_schemas/'))) {
    const v = ed.read(p);
    if (v.title === 'Core symbol' && v.properties?.name) { v.properties.name.maxLength = n; ed.write(p, v); }
  }
}
export function nameLimitFiles(flow: Flow, files: Record<string, string>): string[] {
  const ed = new Editor(files);
  setNameLimit(ed, flow, 1);
  return [...ed.touched].map((r) => ed.repoPath(r));
}

export async function mergeTaskRun(flow: Flow, driverPath: string): Promise<{ run: MergeRun; sandbox: GitSandbox }> {
  const fx = await fixtureOf(flow);
  const s = GitSandbox.create(fx.files);
  initRepoFiles(s.dir, { root: 'api', style: 'paths', pathsDir: 'paths' });
  s.git(['add', '-A']);
  s.commit({ message: 'gitattributes' });
  await s.install({ driverPath });
  const branchFiles = (n: number) => { const ed = new Editor(fx.files); setNameLimit(ed, flow, n); return Object.fromEntries([...ed.touched].map((r) => [ed.repoPath(r), ed.files[ed.repoPath(r)]!])); };
  s.branch('feature', 'main', [{ message: 'feature: names up to 100', files: branchFiles(MERGE_TASK.branch.maxLength) }]);
  s.checkout('main');
  s.commit({ message: 'main: names up to 128', files: branchFiles(MERGE_TASK.main.maxLength) });
  s.checkout('feature');
  const t0 = performance.now();
  const gm = s.git(['merge', '--no-edit', 'main'], { allowFail: true });
  let commands = 1;
  const r = await withEnv(s.env, () => runMerge(s.dir, {}));
  const open = r.conflicts.filter((c) => c.state === 'open');
  const valueConflicts = open.filter((c) => c.rule !== 'MG-010');
  const regressions = open.filter((c) => c.rule === 'MG-010');
  // decided conflicts: whole groups first, then single value conflicts on the name limit
  const done = new Set<string>();
  for (const g of Object.values(r.groups)) {
    if (!g.members.some((m) => valueConflicts.some((c) => c.id === m))) continue;
    await withEnv(s.env, () => mergeResolve(s.dir, g.id, { take: 'current', by: 'bench' }));
    commands++;
    for (const m of g.members) done.add(m);
  }
  for (const c of valueConflicts) {
    if (done.has(c.id)) continue;
    if (!/name\/maxLength$/.test(c.identityPath)) continue;
    await withEnv(s.env, () => mergeResolve(s.dir, c.id, { take: 'current', by: 'bench' }));
    commands++;
  }
  // regressions that only followed from the open conflict: re-run aspec merge, then close what is left as done
  const again = await withEnv(s.env, () => runMerge(s.dir, {}));
  commands++;
  for (const c of again.conflicts.filter((x) => x.state === 'open' && x.rule === 'MG-010')) {
    await withEnv(s.env, () => mergeResolve(s.dir, c.id, { done: true, by: 'bench' }));
    commands++;
  }
  const st = await withEnv(s.env, () => mergeStatus(s.dir));
  commands++;
  const tree = await loadTree(new FsStore(s.dir));
  const check = await runCheck(tree, { noCache: true });
  const resolvedValue = nameLimitFiles(flow, fx.files).map((p) => {
    const f = tree.file(p);
    return (f?.value as { properties?: { name?: { maxLength?: unknown } } } | undefined)?.properties?.name?.maxLength;
  });
  return {
    sandbox: s,
    run: {
      flow, gitMergeExit: gm.code, conflicts: r.conflicts.length, valueConflicts: valueConflicts.length, regressions: regressions.length, groups: Object.keys(r.groups).length,
      commands, resolvedValue, openAfter: st.open.length, checkErrors: check.findings.filter((f) => f.level === 'E').map((f) => f.rule), ms: Math.round(performance.now() - t0),
    },
  };
}

export const driverOut = (dir: string) => join(dir, 'aspec-merge-file.mjs');
