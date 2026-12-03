/**
 * Fixtures for `prepare` and the merge guarantee (AD §9.5): the orders tree (with the public `schemas/Schedule.yaml`)
 * committed on `main` in a git sandbox that has a bare `origin`, the `.gitattributes` and `.gitignore` lines `init`
 * writes (the aspec merge driver is never installed), and helpers to start a ticket from `origin/main`, write and apply
 * its migration, and run the CLI.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { attributeLines, IGNORE_LINES } from '../../src/init/setup.ts';
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import type { ChangeGroup } from '../../src/migrate/index.ts';
import { runGit } from '../../src/vcs/index.ts';
import { gitSandbox, type GitSandbox } from './gitSandbox.ts';
import { migrationText, SCHEDULE } from './migrate.ts';
import { runCli, type CliRun } from './runCli.ts';
import { tempDir } from './tempDir.ts';
import { fixtureFiles } from './tree.ts';

export interface OriginRepo extends GitSandbox {
  /** The `init` commit, pushed to `origin/main` */
  readonly base: string;
  /** The bare repository */
  readonly origin: string;
}

/** The orders tree on `main`, pushed to a bare `origin`; `main` checked out and tracking `origin/main`. */
export async function originRepo(extra: Readonly<Record<string, string>> = {}): Promise<OriginRepo> {
  const repo = await gitSandbox();
  await repo.write({
    ...fixtureFiles('orders/shared'),
    'schemas/Schedule.yaml': SCHEDULE,
    '.gitattributes': `${attributeLines(DEFAULT_LAYOUT, false).join('\n')}\n`,
    '.gitignore': `${IGNORE_LINES.join('\n')}\n`,
    'README.md': 'orders\n',
    ...extra,
  });
  await repo.git(['config', 'user.name', 'Prepare Test']);
  await repo.git(['config', 'user.email', 'prepare@example.invalid']);
  const base = await repo.commit('init');
  const origin = (await tempDir('aspec-origin-')).path;
  await runGit({ cwd: origin }, ['init', '--quiet', '--bare', '--initial-branch=main']);
  await repo.git(['remote', 'add', 'origin', origin]);
  await repo.git(['push', '--quiet', '-u', 'origin', 'main']);
  return { ...repo, base, origin };
}

/** Starts a ticket branch from `origin/main` (tracking it), writes its migration, applies and commits it. */
export async function ticket(
  repo: GitSandbox,
  input: { branch: string; tag: string; changes: readonly ChangeGroup[] },
): Promise<CliRun> {
  await repo.git(['fetch', '--quiet', 'origin']);
  await repo.git(['checkout', '--quiet', '-b', input.branch, '--track', 'origin/main']);
  const base = await repo.rev('origin/main');
  await writeFile(join(repo.dir, `migrations/${input.tag}.yaml`), migrationText(input.tag, base, input.changes));
  const applied = await runCli(['migration', 'apply'], repo.dir);
  await repo.commit(input.tag);
  return applied;
}

/** `aspec prepare --target origin/main --report json` (after a fetch). */
export async function prepare(repo: GitSandbox, args: readonly string[] = []): Promise<CliRun> {
  await repo.git(['fetch', '--quiet', 'origin']);
  return runCli(['prepare', '--target', 'origin/main', '--report', 'json', ...args], repo.dir);
}

/** Merges a branch into `main` with git's plain `merge --no-ff` (no aspec driver) and pushes; exit code of the merge. */
export async function mergeIntoMain(repo: GitSandbox, branch: string): Promise<number> {
  await repo.checkout('main');
  await repo.git(['pull', '--quiet', '--ff-only', 'origin', 'main']);
  const merged = await repo.git(['merge', '--quiet', '--no-ff', '-m', `Merge ${branch}`, branch], [1]);
  if (merged.exitCode === 0) await repo.git(['push', '--quiet', 'origin', 'main']);
  return merged.exitCode;
}

/** A ticket's change: an optional `note` on the public model `Schedule` (no endpoint uses it). */
export const SCHEDULE_NOTE: readonly ChangeGroup[] = [
  { file: 'schemas/Schedule.yaml', add: [{ path: '/properties/note', value: { type: 'string' } }] },
];

/** A ticket's change: the summary of `GET /orders/{orderId}`. */
export const GET_ORDER_SUMMARY: readonly ChangeGroup[] = [
  { file: 'api/orders/getOrder.yaml', update: [{ path: '/summary', value: 'Get one order' }] },
];
