/**
 * A git repository in a temporary directory with deterministic commits: fixed identity, and committer dates that
 * advance one day per commit from 2026-01-01 unless a date is given.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { firstLine, initRepo, runGit, text, type GitContext, type GitOutput } from '../../src/vcs/index.ts';
import { tempDir } from './tempDir.ts';

export interface CommitOptions {
  /** Committer and author date (ISO 8601) */
  readonly date?: string;
  /** Stage everything first (default true) */
  readonly all?: boolean;
}

export interface GitSandbox extends GitContext {
  readonly dir: string;
  /** Writes files (string content, UTF-8), creating folders. */
  write(files: Readonly<Record<string, string | Uint8Array>>): Promise<void>;
  /** Deletes files from the working tree. */
  remove(paths: readonly string[]): Promise<void>;
  /** Stages everything and commits; returns the commit id. */
  commit(message: string, options?: CommitOptions): Promise<string>;
  /** Creates a branch at `from` (default HEAD) and checks it out. */
  branch(name: string, from?: string): Promise<void>;
  checkout(name: string): Promise<void>;
  /** Merge `branch` into the current branch with a merge commit; returns the commit id. */
  merge(branch: string, options?: CommitOptions): Promise<string>;
  /** Commit id of a revision. */
  rev(revision?: string): Promise<string>;
  /** Raw git (isolated environment, fixed identity). */
  git(args: readonly string[], okExitCodes?: readonly number[]): Promise<GitOutput>;
}

const BASE_DAY = Date.parse('2026-01-01T00:00:00Z');
const DAY = 86_400_000;

function identity(date: string): Record<string, string> {
  return {
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_DATE: date,
  };
}

/** Initializes an empty repository on branch `main`. */
export async function gitSandbox(): Promise<GitSandbox> {
  const dir = (await tempDir('aspec-git-')).path;
  const ctx: GitContext = { cwd: dir };
  await initRepo(ctx, 'main');
  let commits = 0;
  const nextDate = (date?: string): string => date ?? new Date(BASE_DAY + DAY * commits++).toISOString();
  const git = (args: readonly string[], okExitCodes: readonly number[] = []): Promise<GitOutput> =>
    runGit(ctx, ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
      okExitCodes,
      env: identity(new Date(BASE_DAY + DAY * commits).toISOString()),
    });
  const commitWith = async (args: readonly string[], options: CommitOptions): Promise<string> => {
    await runGit(ctx, ['-c', 'commit.gpgsign=false', ...args], { env: identity(nextDate(options.date)) });
    return firstLine(await runGit(ctx, ['rev-parse', 'HEAD']));
  };
  return {
    cwd: dir,
    dir,
    async write(files) {
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), content);
      }
    },
    async remove(paths) {
      for (const path of paths) await rm(join(dir, path), { force: true });
    },
    async commit(message, options = {}) {
      if (options.all !== false) await git(['add', '--all']);
      return commitWith(['commit', '--quiet', '--allow-empty', '-m', message], options);
    },
    async branch(name, from = 'HEAD') {
      await git(['checkout', '--quiet', '-b', name, from]);
    },
    async checkout(name) {
      await git(['checkout', '--quiet', name]);
    },
    async merge(branch, options = {}) {
      return commitWith(['merge', '--quiet', '--no-ff', '-m', `Merge ${branch}`, branch], options);
    },
    async rev(revision = 'HEAD') {
      return text(await git(['rev-parse', revision])).trim();
    },
    git,
  };
}
