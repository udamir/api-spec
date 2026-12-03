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
import { DEFAULT_LAYOUT } from '../../src/layout/index.ts';
import {
  applyToBase,
  baseOfStore,
  writeMigration,
  type BaseTree,
  type ChangeGroup,
  type Expected,
  type ExpectedOk,
} from '../../src/migrate/index.ts';
import { sortCodePoint } from '../../src/util/index.ts';
import { gitSandbox, type GitSandbox } from './gitSandbox.ts';
import { modelFile } from './lint.ts';
import { fixtureFiles, memoryStore } from './tree.ts';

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

/** The orders tree (with `schemas/Schedule.yaml`) as an in-memory base, its files overridden by `extra`. */
export async function ordersBase(extra: Readonly<Record<string, string>> = {}): Promise<BaseTree> {
  const files = { ...fixtureFiles('orders/shared'), 'schemas/Schedule.yaml': SCHEDULE, ...extra };
  return baseOfStore(memoryStore(files), DEFAULT_LAYOUT, 'base');
}

/** The orders base with a migration of `changes` applied in memory. */
export async function applied(changes: readonly ChangeGroup[], base?: BaseTree): Promise<Expected> {
  const migration = { migration: 'LB-1', tag: 'LB-1', title: 't', base: 'base', changes };
  const from = base ?? (await ordersBase());
  return applyToBase({ base: from, migration, file: 'migrations/LB-1.yaml', layout: DEFAULT_LAYOUT });
}

/** `applied` that must succeed. */
export async function appliedOk(changes: readonly ChangeGroup[], base?: BaseTree): Promise<ExpectedOk> {
  const result = await applied(changes, base);
  if (!result.ok) throw new Error(`migration failed: ${JSON.stringify(result.findings.map((item) => item.rule))}`);
  return result;
}

/** The text of an expected file. */
export function fileText(expected: ExpectedOk, path: string): string {
  return new TextDecoder().decode(expected.files.get(path));
}

/** Every tree file and the inventory of a working tree, by path. */
export async function treeTexts(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const path of sortCodePoint((await walk(dir, '')).filter((item) => TREE.test(item))))
    out[path] = await readText(dir, path);
  return out;
}
