/**
 * Verification harness (merge orders): helpers for the scenarios beside the permutations (ad-hoc tickets, exact
 * snapshots of a clone, stale merges).
 */
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { replaceOnce, writeText } from '../edit.ts';
import type { GitRepo } from '../git.ts';
import { snapshotFiles, type AspecRun, type Workspace } from '../workspace.ts';
import { describe } from './queue.ts';

export interface Step {
  readonly name: string;
  readonly exit: number;
  readonly rules: string[];
  readonly summary: string;
}

/** A log of CLI steps for one scenario. */
export class Log {
  readonly steps: Step[] = [];
  readonly problems: string[] = [];
  readonly notes: string[] = [];
  private counter = 0;

  readonly ws: Workspace;
  readonly label: string;

  constructor(ws: Workspace, label: string) {
    this.ws = ws;
    this.label = label;
  }

  async aspec(repo: GitRepo, args: readonly string[], exits?: readonly number[]): Promise<AspecRun> {
    const name = `${this.label}/${String(this.counter++).padStart(3, '0')}-${args.slice(0, 2).join('-')}`;
    const run = await this.ws.aspec(args, { in: repo, reports: { json: `${name}.json` } });
    const rules = (run.report?.findings ?? []).map((finding) => finding.rule);
    this.steps.push({ name, exit: run.exitCode, rules, summary: describe(run) });
    if (exits !== undefined && !exits.includes(run.exitCode))
      this.problems.push(`unexpected exit ${run.exitCode} (want ${exits.join('/')}): ${describe(run)}`);
    return run;
  }

  expect(condition: boolean, message: string): void {
    if (!condition) this.problems.push(message);
  }
}

/** A new ticket clone from origin/master with the driver installed and `migration new` run. */
export async function adHoc(
  log: Log,
  options: { clone: string; tag: string; title: string; driver?: boolean },
): Promise<GitRepo> {
  const repo = await log.ws.clone(options.clone);
  await repo.branch(options.tag, 'origin/master');
  if (options.driver !== false) await log.aspec(repo, ['git', 'install'], [0]);
  await log.aspec(repo, ['migration', 'new', options.tag, options.title], [0]);
  return repo;
}

/** Writes the groups into the ticket's migration (`changes: []` replaced), applies, commits, pushes. */
export async function writeGroups(log: Log, repo: GitRepo, tag: string, groups: string): Promise<void> {
  const file = join(repo.dir, `migrations/${tag}.yaml`);
  await writeFile(file, replaceOnce(await readFile(file, 'utf8'), 'changes: []\n', `changes:\n${groups}`));
  await log.aspec(repo, ['migration', 'apply'], [0]);
  await repo.commitAll(`${tag}: work`);
  await repo.push(['origin', tag]);
}

/** Writes tree files, captures, commits, pushes. */
export async function writeFilesAndCapture(
  log: Log,
  repo: GitRepo,
  tag: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  for (const [path, text] of Object.entries(files)) await writeText(repo, path, text);
  await log.aspec(repo, ['migration', 'capture'], [0]);
  await repo.commitAll(`${tag}: work`);
  await repo.push(['origin', tag]);
}

/** Merges `origin/<tag>` into master in `maintainer` (no-ff), pushes; returns the git exit. */
export async function maintainerMerge(maintainer: GitRepo, tag: string): Promise<number> {
  await maintainer.fetch();
  await maintainer.run(['merge', '--quiet', '--ff-only', 'origin/master']);
  const code = await maintainer.mergeNoFf(`origin/${tag}`, `Merge branch '${tag}'`);
  if (code === 0) await maintainer.push(['origin', 'master']);
  return code;
}

export interface CloneState {
  readonly head: string;
  readonly branch: string;
  readonly status: string;
  readonly index: string;
  readonly files: ReadonlyMap<string, Buffer>;
}

/** Everything a rebase could touch in a clone: HEAD, branch, index entries, status, every file outside `.git`. */
export async function cloneState(repo: GitRepo): Promise<CloneState> {
  return {
    head: await repo.rev('HEAD'),
    branch: await repo.text(['symbolic-ref', '--quiet', 'HEAD']),
    status: await repo.text(['status', '--porcelain', '--untracked-files=all', '--ignored']),
    index: await repo.text(['ls-files', '--stage']),
    files: await snapshotFiles(repo.dir, ['.aspec/cache']),
  };
}

/** Differences between two states, as readable lines. */
export function stateDiff(a: CloneState, b: CloneState): string[] {
  const out: string[] = [];
  for (const key of ['head', 'branch', 'status', 'index'] as const)
    if (a[key] !== b[key])
      out.push(`${key}: ${JSON.stringify(a[key]).slice(0, 300)} -> ${JSON.stringify(b[key]).slice(0, 300)}`);
  for (const [path, bytes] of a.files) {
    const other = b.files.get(path);
    if (other === undefined) out.push(`file removed: ${path}`);
    else if (!other.equals(bytes)) out.push(`file changed: ${path}`);
  }
  for (const path of b.files.keys()) if (!a.files.has(path)) out.push(`file added: ${path}`);
  return out;
}
