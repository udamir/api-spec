/**
 * The git operation a merge driver runs in (for the side labels and the merge state keys), read from the git
 * directory and the environment git gives the driver, without starting git. While a driver runs, git has not written
 * MERGE_HEAD yet (it does so when the merge stops): a merge is recognised by the `GITHEAD_<id>` variables git sets for
 * it, a rebase by its `rebase-merge/` or `rebase-apply/` directory (the replayed commit is the last pick of `done`, or
 * `original-commit`), a cherry-pick or revert by CHERRY_PICK_HEAD / REVERT_HEAD when present.
 *
 * Roles: `current` is the branch being updated. In a merge, cherry-pick or revert that is HEAD (`%A`); in a rebase it
 * is the replayed commit (`%B`), so the roles swap.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type OperationKind = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'none';

export interface Operation {
  readonly kind: OperationKind;
  /** The commit that keys the operation: the merged head, the replayed commit, the picked or reverted commit */
  readonly head?: string;
}

export const NO_OPERATION: Operation = { kind: 'none' };

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return undefined;
  }
}

function firstLine(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  const line = text.split('\n', 1).join('').trim();
  return line === '' ? undefined : line;
}

const PICK = /^(?:p|pick|r|reword|e|edit|s|squash|f|fixup)\s+([0-9a-f]{4,64})\b/;

function rebaseHead(gitDir: string): string | undefined {
  const done = readText(join(gitDir, 'rebase-merge', 'done'));
  const picks = (done ?? '').split('\n').flatMap((line) => PICK.exec(line.trim())?.slice(1, 2) ?? []);
  return picks.at(-1) ?? firstLine(readText(join(gitDir, 'rebase-apply', 'original-commit')));
}

function isRebasing(gitDir: string): boolean {
  return (
    readText(join(gitDir, 'rebase-merge', 'head-name')) !== undefined ||
    readText(join(gitDir, 'rebase-apply', 'rebasing')) !== undefined
  );
}

function mergeHead(gitDir: string, env: Readonly<Record<string, string | undefined>>): string | undefined {
  const heads = Object.keys(env)
    .flatMap((key) => /^GITHEAD_([0-9a-f]{40,64})$/.exec(key)?.slice(1, 2) ?? [])
    .sort();
  return heads[0] ?? firstLine(readText(join(gitDir, 'MERGE_HEAD')));
}

function withHead(kind: OperationKind, head: string | undefined): Operation {
  return head === undefined ? { kind } : { kind, head };
}

/** The operation in progress in a git directory. */
export function detectOperation(gitDir: string, env: Readonly<Record<string, string | undefined>>): Operation {
  if (isRebasing(gitDir)) return withHead('rebase', rebaseHead(gitDir));
  const merged = mergeHead(gitDir, env);
  if (merged !== undefined) return { kind: 'merge', head: merged };
  const picked = firstLine(readText(join(gitDir, 'CHERRY_PICK_HEAD')));
  if (picked !== undefined) return { kind: 'cherry-pick', head: picked };
  const reverted = firstLine(readText(join(gitDir, 'REVERT_HEAD')));
  return reverted === undefined ? NO_OPERATION : { kind: 'revert', head: reverted };
}

/** Whether the `current` role is git's `%B` (the replayed commit of a rebase). */
export function currentIsIncomingFile(operation: Operation): boolean {
  return operation.kind === 'rebase';
}
