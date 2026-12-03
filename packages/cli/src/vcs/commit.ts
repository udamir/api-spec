/**
 * Writing commits without touching the working tree: `write-tree`, a tree with given files written over a commit's
 * (in a temporary index), and `commit-tree` with trailers.
 */
import { AspecError } from '../util/index.ts';
import { checkRevision, firstLine, runGit, splitNul, text, type GitContext } from './exec.ts';
import { resolveRef } from './refs.ts';

/** Tree id of the current index. */
export async function writeTree(ctx: GitContext): Promise<string> {
  return firstLine(await runGit(ctx, ['write-tree']));
}

const EMPTY_OID = '0'.repeat(40);
/** Blobs hashed at once while building a tree */
const HASH_BATCH = 16;

async function blobOf(ctx: GitContext, bytes: Uint8Array): Promise<string> {
  return firstLine(await runGit(ctx, ['hash-object', '-w', '--stdin'], { input: bytes }));
}

export interface TreeWithFiles {
  /** The commit whose tree is the start */
  readonly base: string;
  /**
   * Path → content written over it (`null` removes the file). A written file takes its git mode from `modes` when that
   * commit has the path, else from `base`, else 100644, so an executable or a symbolic link keeps its mode.
   */
  readonly files: ReadonlyMap<string, Uint8Array | null>;
  /** The commit the written files' content comes from, whose modes they take first */
  readonly modes?: string;
  /** The temporary index file to build it in (its folder exists; the caller removes it) */
  readonly index: string;
}

/** Path → git mode of every blob of a commit's tree (`ls-tree -r`). */
async function blobModes(ctx: GitContext, commit: string): Promise<ReadonlyMap<string, string>> {
  const output = await runGit(ctx, ['ls-tree', '-r', '-z', '--full-tree', commit]);
  return new Map(
    splitNul(text(output)).map((record) => [
      record.slice(record.indexOf('\t') + 1),
      record.slice(0, record.indexOf(' ')),
    ]),
  );
}

/** The mode a written path takes: from the `modes` commit, else from the base, else a regular file. */
async function modeLookup(ctx: GitContext, input: TreeWithFiles): Promise<(path: string) => string> {
  const [base, from] = await Promise.all([
    blobModes(ctx, input.base),
    input.modes === undefined ? new Map<string, string>() : blobModes(ctx, input.modes),
  ]);
  return (path) => from.get(path) ?? base.get(path) ?? '100644';
}

/**
 * The tree of `base` with `files` written over it, built from the bytes in a temporary index: neither the index nor
 * the working tree is read or touched, so ignored paths and files not on disk work alike.
 */
export async function treeWithFiles(ctx: GitContext, input: TreeWithFiles): Promise<string> {
  const env = { GIT_INDEX_FILE: input.index };
  await runGit(ctx, ['read-tree', input.base], { env });
  const modeOf = await modeLookup(ctx, input);
  const files = [...input.files];
  const entries: string[] = [];
  for (let start = 0; start < files.length; start += HASH_BATCH) {
    const batch = files.slice(start, start + HASH_BATCH);
    entries.push(
      ...(await Promise.all(
        batch.map(async ([path, bytes]) =>
          bytes === null ? `0 ${EMPTY_OID}\t${path}\0` : `${modeOf(path)} ${await blobOf(ctx, bytes)}\t${path}\0`,
        ),
      )),
    );
  }
  await runGit(ctx, ['update-index', '-z', '--index-info'], { env, input: entries.join('') });
  return firstLine(await runGit(ctx, ['write-tree'], { env }));
}

export interface Identity {
  readonly name: string;
  readonly email: string;
  /** Any date git accepts (`2026-01-01T00:00:00Z`, `@1700000000 +0000`) */
  readonly date: string;
}

export interface Trailer {
  readonly key: string;
  readonly value: string;
}

export interface CommitTreeOptions {
  readonly tree: string;
  readonly parents: readonly string[];
  readonly message: string;
  readonly trailers?: readonly Trailer[];
  /** Author and committer; without it git's configured identity is used */
  readonly identity?: Identity;
}

const TRAILER_KEY = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

function invalidTrailer(trailer: Trailer): AspecError {
  return new AspecError('config', { rule: 'IN-006', template: 'invalid-option', actual: trailer.key });
}

/** The commit message with trailers appended as a final paragraph (`Key: value`). */
export function formatMessage(message: string, trailers: readonly Trailer[] = []): string {
  for (const trailer of trailers) {
    if (!TRAILER_KEY.test(trailer.key) || /[\r\n]/.test(trailer.value)) throw invalidTrailer(trailer);
  }
  const body = message.trimEnd();
  if (trailers.length === 0) return `${body}\n`;
  const lines = trailers.map((trailer) => `${trailer.key}: ${trailer.value}`).join('\n');
  return `${body}\n\n${lines}\n`;
}

function identityEnv(identity: Identity): Record<string, string> {
  return {
    GIT_AUTHOR_NAME: identity.name,
    GIT_AUTHOR_EMAIL: identity.email,
    GIT_AUTHOR_DATE: identity.date,
    GIT_COMMITTER_NAME: identity.name,
    GIT_COMMITTER_EMAIL: identity.email,
    GIT_COMMITTER_DATE: identity.date,
  };
}

/** Creates a commit object (any number of parents) and returns its id; no ref moves. */
export async function commitTree(ctx: GitContext, options: CommitTreeOptions): Promise<string> {
  const message = formatMessage(options.message, options.trailers);
  const parents = await Promise.all(options.parents.map((parent) => resolveRef(ctx, parent)));
  const args = ['commit-tree', '--no-gpg-sign', ...parents.flatMap((parent) => ['-p', parent]), '-F', '-'];
  const identity = options.identity;
  const output = await runGit(ctx, [...args, checkRevision(options.tree)], {
    input: message,
    isolated: identity !== undefined,
    ...(identity === undefined ? {} : { env: identityEnv(identity) }),
  });
  return firstLine(output);
}
