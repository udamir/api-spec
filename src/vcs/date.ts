/**
 * Reference date (HLD §2.4, decisions 19 and 40; DD §6.18; M-37) and changed-file scope (M-38). Added by Track C.
 * Order: `--as-of`; else the committer date of HEAD (the latest parent date for a merge commit); with `--target`,
 * the later of that and the target commit's committer date; outside a git work tree, the clock.
 */
import { git, isWorkTree } from './git.ts';

export type AsOfSource = 'option' | 'head' | 'head-parents' | 'target' | 'clock';
export interface AsOfResult { date: string; source: AsOfSource }

export class VcsUsageError extends Error {}

function iso(d: string): string { return new Date(d).toISOString(); }

async function committerDate(cwd: string, rev: string): Promise<string> {
  return iso((await git(cwd, ['log', '-1', '--format=%cI', rev])).stdout.trim());
}

export async function resolveAsOf(o: { cwd: string; asOf?: string; target?: string; clock?: () => Date }): Promise<AsOfResult> {
  if (o.asOf) {
    const s = /^\d{4}-\d{2}-\d{2}$/.test(o.asOf) ? `${o.asOf}T00:00:00Z` : o.asOf;
    const d = new Date(s);
    if (Number.isNaN(d.getTime())) throw new VcsUsageError(`invalid --as-of date: ${o.asOf}`);
    return { date: d.toISOString(), source: 'option' };
  }
  const inGit = await isWorkTree(o.cwd);
  if (!inGit) {
    if (o.target) throw new VcsUsageError('--target needs a git work tree');
    return { date: (o.clock ?? (() => new Date()))().toISOString(), source: 'clock' };
  }
  const head = await git(o.cwd, ['log', '-1', '--format=%cI%x00%P', 'HEAD'], { allowFail: true });
  if (head.code !== 0) return { date: (o.clock ?? (() => new Date()))().toISOString(), source: 'clock' };
  const [own, parents] = head.stdout.trim().split('\0') as [string, string | undefined];
  let res: AsOfResult = { date: iso(own), source: 'head' };
  const ps = (parents ?? '').split(' ').filter(Boolean);
  if (ps.length > 1) {
    const dates = await Promise.all(ps.map((p) => committerDate(o.cwd, p)));
    res = { date: dates.sort().at(-1)!, source: 'head-parents' };
  }
  if (o.target) {
    const t = await committerDate(o.cwd, o.target);
    if (t > res.date) res = { date: t, source: 'target' };
  }
  return res;
}

export interface ChangedFiles { changed: string[]; deleted: string[] }

/** Changed files for `--changed-since <ref>` (working tree vs ref) or `--staged` (index vs HEAD). */
export async function changedFiles(cwd: string, o: { since?: string; staged?: boolean }): Promise<ChangedFiles> {
  if (!(await isWorkTree(cwd))) throw new VcsUsageError(`${o.staged ? '--staged' : '--changed-since'} needs a git work tree`);
  const args = o.staged ? ['diff', '--cached', '--name-status', '-z', '--no-renames'] : ['diff', '--name-status', '-z', '--no-renames', o.since!];
  const r = await git(cwd, args);
  const parts = r.stdout.split('\0').filter((x) => x !== '');
  const changed: string[] = [];
  const deleted: string[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const status = parts[i]!;
    const path = parts[i + 1]!;
    changed.push(path);
    if (status.startsWith('D')) deleted.push(path);
  }
  if (!o.staged) {
    // untracked files are changes too (git diff does not list them)
    const u = await git(cwd, ['ls-files', '--others', '--exclude-standard', '-z']);
    for (const p of u.stdout.split('\0')) if (p) changed.push(p);
  }
  return { changed: [...new Set(changed)].sort(), deleted };
}

/** Last commit time (seconds) of each file since `base`; uncommitted changes rank as the most recent. */
export async function changeTimes(cwd: string, files: string[], base?: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const f of files) {
    const r = await git(cwd, ['log', '-1', '--format=%ct', ...(base ? [`${base}..HEAD`] : []), '--', f], { allowFail: true });
    const t = Number(r.stdout.trim());
    out[f] = Number.isFinite(t) && t > 0 ? t : Number.MAX_SAFE_INTEGER;
  }
  return out;
}
