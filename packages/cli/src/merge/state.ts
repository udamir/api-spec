/**
 * The merge state (AD §12.3): `$(git rev-parse --git-path aspec)/merge-state.json`, keyed by the git operation, so a
 * state left behind by an aborted operation is never reused. Each driver run adds or replaces the record of its file;
 * the tree-level `aspec merge` reads them. Conflict ids are the first 12 hex digits of SHA-256 of rule, file and
 * identity path. Writes are atomic (temporary file, then rename).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { runGit, text } from '../vcs/index.ts';
import {
  canonicalJson,
  codePointCompare,
  getProp,
  isJson,
  isJsonObject,
  sha256,
  type Json,
  type JsonObject,
} from '../util/index.ts';
import type { Operation } from './operation.ts';

export const STATE_SCHEMA = 'aspec-merge-state/1';
export const STATE_FILE = 'merge-state.json';

export interface Repository {
  /** Absolute git directory (of the worktree) */
  readonly gitDir: string;
  /** Absolute path of the merge state file */
  readonly statePath: string;
}

/** The git directory and state path of the repository around `cwd`, or `undefined` outside one (or without git). */
export async function locateRepository(cwd: string, git?: string): Promise<Repository | undefined> {
  try {
    const output = await runGit(
      { cwd, ...(git === undefined ? {} : { binary: git }) },
      ['rev-parse', '--absolute-git-dir', '--git-path', 'aspec'],
      {
        okExitCodes: [128],
      },
    );
    const [gitDir, aspecDir] = text(output).split('\n');
    if (output.exitCode !== 0 || gitDir === undefined || aspecDir === undefined) return undefined;
    return { gitDir, statePath: join(resolve(cwd, aspecDir), STATE_FILE) };
  } catch {
    return undefined;
  }
}

/** Conflict id (AD §12.3). */
export function conflictId(rule: string, file: string, path: string): string {
  return sha256(`${rule}\u0000${file}\u0000${path}`).slice(0, 12);
}

function operationJson(operation: Operation): JsonObject {
  return operation.head === undefined ? { kind: operation.kind } : { kind: operation.kind, head: operation.head };
}

async function previousFiles(statePath: string, operation: JsonObject): Promise<JsonObject> {
  try {
    const value: unknown = JSON.parse(await readFile(statePath, 'utf8'));
    if (!isJson(value) || !isJsonObject(value)) return {};
    const sameOperation = canonicalJson(getProp(value, 'operation') ?? null) === canonicalJson(operation);
    const files = getProp(value, 'files');
    return sameOperation && isJsonObject(files) ? files : {};
  } catch {
    return {};
  }
}

/** Adds or replaces the record of one file in the state of the current operation. */
export async function recordMerge(
  repository: Repository,
  operation: Operation,
  file: string,
  record: Json,
): Promise<void> {
  const key = operationJson(operation);
  const files = { ...(await previousFiles(repository.statePath, key)), [file]: record };
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => codePointCompare(a, b)));
  const state = { schema: STATE_SCHEMA, operation: key, files: sorted };
  await mkdir(dirname(repository.statePath), { recursive: true });
  const temporary = `${repository.statePath}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`);
  await rename(temporary, repository.statePath);
}
