/** The working tree: repository discovery, initialization, staging and status. */
import { firstLine, runGit, splitNul, text, type GitContext } from './exec.ts';

/** Whether `ctx.cwd` is inside a git working tree. */
export async function isWorkTree(ctx: GitContext): Promise<boolean> {
  const output = await runGit(ctx, ['rev-parse', '--is-inside-work-tree'], { okExitCodes: [128] });
  return output.exitCode === 0 && firstLine(output) === 'true';
}

/**
 * The path of `ctx.cwd` inside its working tree (`''` at the root, `sub/dir/` below it), or `undefined` outside a
 * repository.
 */
export async function repositoryPrefix(ctx: GitContext): Promise<string | undefined> {
  if (!(await isWorkTree(ctx))) return undefined;
  return firstLine(await runGit(ctx, ['rev-parse', '--show-prefix']));
}

/** Absolute path of the working tree root containing `ctx.cwd`. */
export async function repoRoot(ctx: GitContext): Promise<string> {
  return firstLine(await runGit(ctx, ['rev-parse', '--show-toplevel']));
}

/** Creates a repository in `ctx.cwd` (tests and `init` sandboxes). */
export async function initRepo(ctx: GitContext, initialBranch = 'main'): Promise<void> {
  await runGit(ctx, ['init', '--quiet', `--initial-branch=${initialBranch}`]);
}

/** Stages paths (read from stdin, so any number and any characters). */
export async function add(ctx: GitContext, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  const input = paths.map((path) => `${path}\0`).join('');
  await runGit(ctx, ['add', '--pathspec-from-file=-', '--pathspec-file-nul', '--'], { input });
}

export interface StatusEntry {
  /** Index status character (`?` untracked, `U` unmerged, space unchanged) */
  readonly index: string;
  /** Working tree status character */
  readonly worktree: string;
  readonly path: string;
  /** Source path of a rename or copy */
  readonly from?: string;
}

/** Parses `git status --porcelain=v1 -z` records. */
export function parseStatus(records: readonly string[]): StatusEntry[] {
  const out: StatusEntry[] = [];
  const queue = [...records];
  for (let record = queue.shift(); record !== undefined; record = queue.shift()) {
    const entry = { index: record.charAt(0), worktree: record.charAt(1), path: record.slice(3) };
    const renamed = entry.index === 'R' || entry.index === 'C';
    out.push(renamed ? { ...entry, from: queue.shift() ?? '' } : entry);
  }
  return out;
}

/** Status of the working tree and index, untracked files included. */
export async function statusPorcelain(ctx: GitContext): Promise<readonly StatusEntry[]> {
  const output = await runGit(ctx, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  return parseStatus(splitNul(text(output)));
}
