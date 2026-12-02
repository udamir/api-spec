/** Writing commits without touching the working tree: `write-tree` and `commit-tree` with trailers. */
import { AspecError } from '../util/index.ts';
import { checkRevision, firstLine, runGit, type GitContext } from './exec.ts';
import { resolveRef } from './refs.ts';

/** Tree id of the current index. */
export async function writeTree(ctx: GitContext): Promise<string> {
  return firstLine(await runGit(ctx, ['write-tree']));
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
