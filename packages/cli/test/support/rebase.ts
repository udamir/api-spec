/**
 * Rebase fixtures: the orders tree on `main` (`ordersRepo`), a ticket migration applied and committed on `feature`,
 * and target migrations applied and committed on `main` after it, so `aspec rebase --target main` has something to
 * replay. Every migration is applied with the real CLI (`migration apply --migration <file>`).
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangeGroup } from '../../src/migrate/index.ts';
import { isJsonArray, isJsonObject, type JsonObject } from '../../src/util/index.ts';
import type { GitSandbox } from './gitSandbox.ts';
import { parseYaml } from '../../src/yaml/index.ts';
import { migrationText, ordersRepo, readText, type OrdersRepo } from './migrate.ts';
import { runCli, type CliRun } from './runCli.ts';

export interface RebaseRepo extends OrdersRepo {
  /** The feature migration's file */
  readonly file: string;
}

/** Writes a migration on the current branch, applies it with the CLI and commits; fails the test when apply fails. */
export async function applyAndCommit(
  repo: OrdersRepo,
  at: { tag: string; base: string; changes: readonly ChangeGroup[]; title?: string },
): Promise<string> {
  const file = `migrations/${at.tag}.yaml`;
  await writeFile(join(repo.dir, file), migrationText(at.tag, at.base, at.changes, at.title));
  const applied = await runCli(['migration', 'apply', '--migration', file, '--report', 'json'], repo.dir);
  if (applied.exitCode !== 0)
    throw new Error(
      `apply ${at.tag} failed: ${JSON.stringify(applied.report?.findings.map((item) => [item.rule, item.location]))}`,
    );
  return repo.commit(at.tag);
}

/**
 * The orders repository with the feature migration `FE-1` (`feature`) and the target migrations (`main`, each on the
 * previous one's tip), `feature` checked out.
 */
export async function rebaseRepo(input: {
  readonly feature: readonly ChangeGroup[];
  readonly target: readonly (readonly ChangeGroup[])[];
  readonly extra?: Readonly<Record<string, string>>;
}): Promise<RebaseRepo> {
  const repo = await ordersRepo({ '.gitignore': '.aspec/\n', ...input.extra });
  await applyAndCommit(repo, { tag: 'FE-1', base: repo.base, changes: input.feature });
  await repo.checkout('main');
  for (const [index, changes] of input.target.entries())
    await applyAndCommit(repo, { tag: `TG-${index + 1}`, base: await repo.rev('main'), changes });
  await repo.checkout('feature');
  return { ...repo, file: 'migrations/FE-1.yaml' };
}

/** `aspec <args> --report json` in the repository. */
export function aspec(repo: { readonly dir: string }, args: readonly string[]): Promise<CliRun> {
  return runCli([...args, '--report', 'json'], repo.dir);
}

/** `report.data` of a run. */
export function dataOf(run: CliRun): JsonObject {
  const value = run.report?.data;
  return value !== undefined && isJsonObject(value) ? value : {};
}

/** The objects of a list in `report.data` (`open`, `conflicts`, `resolved`, `remaining`). */
export function recordsOf(run: CliRun, key: string): JsonObject[] {
  const value = dataOf(run)[key];
  return isJsonArray(value) ? value.filter(isJsonObject) : [];
}

/** The ids of the open conflicts a run lists (`aspec conflicts`) or stopped on (`aspec rebase`). */
export function openIds(run: CliRun): string[] {
  const records = [...recordsOf(run, 'open'), ...recordsOf(run, 'conflicts')];
  return records.flatMap((item) => (typeof item['id'] === 'string' ? [item['id']] : []));
}

/** Parent commits of HEAD. */
export async function parentsOf(repo: GitSandbox): Promise<string[]> {
  return (await repo.git(['log', '-1', '--format=%P'])).stdout.toString().trim().split(' ');
}

/** Rule ids of a run's findings. */
export function rulesOf(run: CliRun): string[] {
  return (run.report?.findings ?? []).map((item) => `${item.rule} ${item.message.template}`);
}

/** The parsed migration file of a repository. */
export async function migrationValue(repo: RebaseRepo): Promise<JsonObject> {
  const parsed = parseYaml(await readText(repo.dir, repo.file));
  return parsed.ok && isJsonObject(parsed.value) ? parsed.value : {};
}
