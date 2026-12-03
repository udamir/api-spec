/** Reading trees, the index and differences between commits. Paths are repository-relative with `/`. */
import { realpathSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { firstLine, runGit, splitNul, text, type GitContext } from './exec.ts';
import { resolveRef } from './refs.ts';

export interface TreeEntry {
  readonly mode: string;
  readonly type: 'blob' | 'tree' | 'commit';
  readonly oid: string;
  readonly path: string;
}

/** One `ls-tree -z` record (`<mode> <type> <oid>\t<path>`). */
export function parseTreeRecord(record: string): TreeEntry {
  const tab = record.indexOf('\t');
  const [mode = '', type = '', oid = ''] = record.slice(0, tab).split(' ');
  return { mode, type: type === 'tree' || type === 'commit' ? type : 'blob', oid, path: record.slice(tab + 1) };
}

/** Every blob (and submodule commit) of a commit's tree, recursively, in git's order. */
export async function lsTree(ctx: GitContext, revision: string): Promise<readonly TreeEntry[]> {
  const commit = await resolveRef(ctx, revision);
  const output = await runGit(ctx, ['ls-tree', '-r', '-z', '--full-tree', commit]);
  return splitNul(text(output)).map(parseTreeRecord);
}

/** Content of `path` at `revision`, or `undefined` when the path does not exist there. Throws when the revision is missing. */
export async function readFileAt(ctx: GitContext, revision: string, path: string): Promise<Uint8Array | undefined> {
  const commit = await resolveRef(ctx, revision);
  const output = await runGit(ctx, ['cat-file', 'blob', `${commit}:${path}`], { okExitCodes: [128] });
  return output.exitCode === 0 ? new Uint8Array(output.stdout) : undefined;
}

export interface IndexEntry {
  readonly mode: string;
  readonly oid: string;
  /** 0 for a merged entry; 1, 2, 3 for base, ours, theirs of a conflict */
  readonly stage: number;
  readonly path: string;
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The index git hands a hook (`GIT_INDEX_FILE`: the temporary index of `git commit -a` or `git commit <paths>`), when
 * it lies inside this repository's git directory; `runGit` drops inherited `GIT_*` variables, so it is passed on
 * explicitly. An index of another repository (aspec run from a hook elsewhere) is ignored. A relative value is
 * relative to the process directory, where git started the hook.
 */
async function hookIndexEnv(ctx: GitContext): Promise<Record<string, string>> {
  const value = process.env['GIT_INDEX_FILE'];
  if (value === undefined || value === '') return {};
  const file = realPath(resolve(value));
  const gitDir = realPath(firstLine(await runGit(ctx, ['rev-parse', '--absolute-git-dir'])));
  return file.startsWith(gitDir + sep) ? { GIT_INDEX_FILE: file } : {};
}

/**
 * Entries of the index (`git ls-files --stage`), including conflict stages: the index the next commit is made from,
 * so inside a pre-commit hook the one git gave the hook.
 */
export async function lsIndex(ctx: GitContext): Promise<readonly IndexEntry[]> {
  const output = await runGit(ctx, ['ls-files', '--stage', '-z'], { env: await hookIndexEnv(ctx) });
  return splitNul(text(output)).map(parseIndexRecord);
}

/** One `ls-files --stage -z` record (`<mode> <oid> <stage>\t<path>`). */
export function parseIndexRecord(record: string): IndexEntry {
  const tab = record.indexOf('\t');
  const [mode = '', oid = '', stage = '0'] = record.slice(0, tab).split(' ');
  return { mode, oid, stage: Number(stage), path: record.slice(tab + 1) };
}

export type ChangeStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T';

export interface NameStatus {
  readonly status: ChangeStatus;
  readonly path: string;
  /** Source path of a rename or copy */
  readonly from?: string;
  /** Similarity percentage of a rename or copy */
  readonly score?: number;
}

const STATUSES: readonly ChangeStatus[] = ['A', 'M', 'D', 'R', 'C', 'T'];

function statusOf(code: string): ChangeStatus {
  return STATUSES.find((status) => code.startsWith(status)) ?? 'M';
}

/** Parses `git diff --name-status -z` output. */
export function parseNameStatus(records: readonly string[]): NameStatus[] {
  const out: NameStatus[] = [];
  const queue = [...records];
  for (let code = queue.shift(); code !== undefined; code = queue.shift()) {
    const status = statusOf(code);
    if (status === 'R' || status === 'C') {
      const from = queue.shift() ?? '';
      out.push({ status, from, path: queue.shift() ?? '', score: Number(code.slice(1)) });
    } else {
      out.push({ status, path: queue.shift() ?? '' });
    }
  }
  return out;
}

/** Files changed from commit `a` to commit `b`, with rename detection. */
export async function diffNameStatus(ctx: GitContext, a: string, b: string): Promise<readonly NameStatus[]> {
  const [left, right] = await Promise.all([resolveRef(ctx, a), resolveRef(ctx, b)]);
  const output = await runGit(ctx, ['diff', '--name-status', '-z', '--find-renames', '--no-color', left, right]);
  return parseNameStatus(splitNul(text(output)));
}
