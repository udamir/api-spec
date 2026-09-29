/**
 * `apicli merge --prepare-ide` and `--restore-stages` (DD §6.14.11, M-57).
 * Rewrites index stages 1/2/3 of conflicted files so IDE merge dialogs show only the real conflicts: stage 1 = auto
 * result with every conflict at base, stages 2/3 = auto result with conflicts at the side that position holds (in a
 * rebase stage 2 holds %A = incoming). The working file keeps the driver's markers. Original entries are saved in the
 * merge state; `--restore-stages` writes them back.
 */
import { git } from '../vcs/git.ts';
import { mergeFile } from './engine.ts';
import { fileKindFromPath } from './kind.ts';
import { loadState, saveState, withLock } from './state.ts';
import { operationContext, unmergedEntries } from './tree.ts';

export interface IdeResult { exitCode: number; message: string; rewritten: string[]; skipped: { path: string; reason: string }[] }

async function show(cwd: string, spec: string): Promise<string | undefined> {
  const r = await git(cwd, ['show', spec], { allowFail: true });
  return r.code === 0 ? r.stdout : undefined;
}

export async function prepareIde(cwd: string): Promise<IdeResult> {
  const oc = await operationContext(cwd);
  if ('error' in oc) return { exitCode: 2, message: oc.error, rewritten: [], skipped: [] };
  return withLock(oc.gitDir, async () => {
    const { state } = loadState(oc.gitDir, oc.op.key, oc.op.labels);
    const saved: Record<string, string[]> = state.savedStages ?? {};
    const rewritten: string[] = [];
    const skipped: { path: string; reason: string }[] = [];
    const lines: string[] = [];
    for (const u of await unmergedEntries(cwd)) {
      if (!u.stages[1] || !u.stages[2] || !u.stages[3]) { skipped.push({ path: u.path, reason: !u.stages[1] ? 'no base stage (add/add)' : 'a side is missing (modify/delete)' }); continue; }
      const kind = fileKindFromPath(u.path);
      if (kind === 'unknown') { skipped.push({ path: u.path, reason: 'not a tree file' }); continue; }
      const base = await show(cwd, `:1:${u.path}`);
      const cur = await show(cwd, `:${oc.stageOf.current}:${u.path}`);
      const inc = await show(cwd, `:${oc.stageOf.incoming}:${u.path}`);
      if (base === undefined || cur === undefined || inc === undefined) { skipped.push({ path: u.path, reason: 'stage unreadable' }); continue; }
      const r = mergeFile(base, cur, inc, kind, { file: u.path });
      if (r.fallback || r.clean || !r.variants) { skipped.push({ path: u.path, reason: r.fallback ? 'text fallback (MG-009)' : 'no semantic conflict' }); continue; }
      const variant = { 1: r.variants.base, [oc.stageOf.current]: r.variants.current, [oc.stageOf.incoming]: r.variants.incoming } as Record<1 | 2 | 3, string>;
      if (!saved[u.path]) saved[u.path] = ([1, 2, 3] as const).map((s) => `${u.stages[s]!.mode} ${u.stages[s]!.sha} ${s}\t${u.path}`);
      for (const s of [1, 2, 3] as const) {
        const sha = (await git(cwd, ['hash-object', '-w', '--stdin'], { input: variant[s] })).stdout.trim();
        lines.push(`${u.stages[s]!.mode} ${sha} ${s}\t${u.path}`);
      }
      rewritten.push(u.path);
    }
    if (lines.length) await git(cwd, ['update-index', '--index-info'], { input: lines.join('\n') + '\n' });
    state.savedStages = saved;
    saveState(oc.gitDir, state);
    return { exitCode: 0, message: `rewrote stages of ${rewritten.length} file(s)`, rewritten, skipped };
  });
}

export async function restoreStages(cwd: string): Promise<IdeResult> {
  const oc = await operationContext(cwd);
  if ('error' in oc) return { exitCode: 2, message: oc.error, rewritten: [], skipped: [] };
  return withLock(oc.gitDir, async () => {
    const { state } = loadState(oc.gitDir, oc.op.key);
    const saved = state.savedStages ?? {};
    const lines = Object.values(saved).flat();
    if (lines.length) await git(cwd, ['update-index', '--index-info'], { input: lines.join('\n') + '\n' });
    const restored = Object.keys(saved);
    delete state.savedStages;
    saveState(oc.gitDir, state);
    return { exitCode: 0, message: `restored stages of ${restored.length} file(s)`, rewritten: restored, skipped: [] };
  });
}
