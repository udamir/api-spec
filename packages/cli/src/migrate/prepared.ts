/**
 * Whether a branch is prepared (AD §9.5): HEAD holds the migration and the tree it produces on the target tip, and the
 * target tip is in HEAD's history, so the MR merges as it is. `prepare` and `migration status` share it.
 */
import type { Layout } from '../layout/index.ts';
import { GitTreeStore, gitBlobId } from '../store/index.ts';
import { sortCodePoint } from '../util/index.ts';
import { isAncestor, revParse, runGit, text, type GitContext } from '../vcs/index.ts';
import type { ExpectedOk } from './expected.ts';
import type { Target } from './open.ts';
import { isExpectedPath } from './state.ts';

/**
 * The paths whose content at `commit` differs from `files` (`null`: the file is absent): every path of `files` and
 * every expected path (tree files and the inventory) of the commit, which `files` must then hold to be equal, in
 * code-point order.
 */
export async function changedFromCommit(input: {
  readonly git: GitContext;
  readonly commit: string;
  readonly files: ReadonlyMap<string, Uint8Array | null>;
  readonly layout: Layout;
}): Promise<string[]> {
  const store = await GitTreeStore.open(input.git, input.commit);
  try {
    const listed = (await store.list()).filter((path) => isExpectedPath(path, input.layout));
    const paths = new Set([...input.files.keys(), ...listed]);
    return sortCodePoint(
      [...paths].filter((path) => {
        const bytes = input.files.get(path) ?? undefined;
        return (bytes === undefined ? undefined : gitBlobId(bytes)) !== store.blobId(path);
      }),
    );
  } finally {
    await store.close();
  }
}

/** The expected files with the migration file's text. */
export function preparedFiles(
  expected: ExpectedOk,
  migration: { file: string; text: string },
): Map<string, Uint8Array> {
  return new Map([...expected.files, [migration.file, new TextEncoder().encode(migration.text)]]);
}

/** The trailers `prepare` writes, by key. */
export const PREPARE_TRAILERS = { tag: 'Aspec-Tag', target: 'Aspec-Target' } as const;

/** The last value of a `Key: value` trailer line in a commit message. */
function trailer(message: string, key: string): string | undefined {
  const prefix = `${key}: `;
  return message
    .split('\n')
    .filter((line) => line.startsWith(prefix))
    .map((line) => line.slice(prefix.length).trim())
    .at(-1);
}

export interface PreparedInput {
  readonly git: GitContext;
  readonly expected: ExpectedOk;
  readonly migration: { readonly file: string; readonly text: string; readonly migration: { readonly tag: string } };
  readonly target: Target;
  readonly layout: Layout;
  /** Files outside the tree HEAD must hold as well (`null`: absent) */
  readonly others?: ReadonlyMap<string, Uint8Array | null>;
}

export interface PreparedState {
  /** Paths HEAD holds differently from the migration, its expected tree and `others` */
  readonly paths: readonly string[];
  /** The target tip is in HEAD's history */
  readonly contains: boolean;
  /** HEAD is a prepare commit of this migration for this target tip (its trailers) */
  readonly marked: boolean;
  /** All of it, with the migration based on the target tip: the branch merges as it is */
  readonly prepared: boolean;
}

/** How far `head` is from being prepared for the target. */
export async function preparedState(input: PreparedInput & { readonly head: string }): Promise<PreparedState> {
  const { git, target, head } = input;
  const files = new Map<string, Uint8Array | null>([
    ...(input.others ?? []),
    ...preparedFiles(input.expected, input.migration),
  ]);
  const paths = await changedFromCommit({ git, commit: head, files, layout: input.layout });
  const contains = await isAncestor(git, target.commit, head);
  const message = text(await runGit(git, ['log', '-1', '--format=%B', head]));
  const marked =
    trailer(message, PREPARE_TRAILERS.tag) === input.migration.migration.tag &&
    trailer(message, PREPARE_TRAILERS.target) === target.commit;
  const based = input.expected.base.commit === target.commit;
  return { paths, contains, marked, prepared: based && contains && marked && paths.length === 0 };
}

/**
 * Whether HEAD is prepared for the target (AD §9.5): a prepare commit of the migration for the target tip (trailers
 * `Aspec-Tag`, `Aspec-Target`) holding the migration file and exactly the expected tree, the migration based on the
 * tip, and the tip in HEAD's history.
 */
export async function isPrepared(input: PreparedInput): Promise<boolean> {
  const head = await revParse(input.git, 'HEAD');
  return head !== undefined && (await preparedState({ ...input, head })).prepared;
}
