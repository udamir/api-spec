/**
 * Migration fixtures: the AD §8.5 orders tree (shared mode) committed on `main` in a git sandbox, with a public model
 * `schemas/Schedule.yaml` no endpoint uses, and helpers to write a migration file and read tree files.
 *
 * - `ordersRepo()`: the sandbox on branch `feature` cut from `main` (the `init` commit), `main` as its upstream.
 * - `migrationText(tag, base, changes)`: a migration file's text.
 * - `readText(dir, path)`, `treeTexts(dir)`: files of a working tree (the tree folders and the inventory).
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeMigration, type ChangeGroup } from '../../src/migrate/index.ts';
import { sortCodePoint } from '../../src/util/index.ts';
import { gitSandbox, type GitSandbox } from './gitSandbox.ts';
import { modelFile } from './lint.ts';
import { fixtureFiles } from './tree.ts';

export interface OrdersRepo extends GitSandbox {
  /** The `init` commit on `main` */
  readonly base: string;
}

/** A public model no endpoint uses (MCD S-03's `Schedule`). */
export const SCHEDULE = modelFile({
  type: 'object',
  required: ['startTs'],
  properties: { startTs: { type: 'string' }, endTs: { type: 'string' } },
});

/** The orders tree on `main` (one commit) and branch `feature` checked out, tracking `main`. */
export async function ordersRepo(extra: Readonly<Record<string, string>> = {}): Promise<OrdersRepo> {
  const repo = await gitSandbox();
  await repo.write({ ...fixtureFiles('orders/shared'), 'schemas/Schedule.yaml': SCHEDULE, ...extra });
  const base = await repo.commit('init');
  await repo.branch('feature');
  await repo.git(['branch', '--set-upstream-to=main']);
  return { ...repo, base };
}

/** The text of a migration file. */
export function migrationText(tag: string, base: string, changes: readonly ChangeGroup[], title = 'A change'): string {
  return writeMigration({ migration: tag, tag, title, base, changes });
}

export async function readText(dir: string, path: string): Promise<string> {
  return readFile(join(dir, path), 'utf8');
}

async function walk(root: string, folder: string): Promise<string[]> {
  const entries = await readdir(join(root, folder), { withFileTypes: true }).catch(() => []);
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = folder === '' ? entry.name : `${folder}/${entry.name}`;
      return entry.isDirectory() ? walk(root, path) : [path];
    }),
  );
  return nested.flat();
}

const TREE = /^(openapi\.yaml|migrations\.yaml|(api|schemas|types|examples|securitySchemes)\/.*)$/;

/** Every tree file and the inventory of a working tree, by path. */
export async function treeTexts(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const path of sortCodePoint((await walk(dir, '')).filter((item) => TREE.test(item))))
    out[path] = await readText(dir, path);
  return out;
}
