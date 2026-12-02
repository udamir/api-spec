/**
 * Stores over git objects, read without a checkout: a commit's tree (`ls-tree` + `cat-file --batch`) and the index
 * (stage 0 entries; conflicted paths are listed separately). Close them to end the `cat-file` process.
 */
import { codePointCompare } from '../util/index.ts';
import { lsIndex, lsTree, openCatFile, resolveRef, type CatFileReader, type GitContext } from '../vcs/index.ts';
import { checkRepoPath, underPrefix } from './path.ts';
import type { FileStore } from './types.ts';

abstract class BlobStore implements FileStore {
  abstract readonly kind: 'git-tree' | 'git-index';
  readonly #ctx: GitContext;
  readonly #blobs: ReadonlyMap<string, string>;
  readonly #paths: readonly string[];
  #reader: CatFileReader | undefined;

  protected constructor(ctx: GitContext, blobs: ReadonlyMap<string, string>) {
    this.#ctx = ctx;
    this.#blobs = blobs;
    this.#paths = [...blobs.keys()].sort(codePointCompare);
  }

  async list(prefix = ''): Promise<readonly string[]> {
    return this.#paths.filter(underPrefix(prefix));
  }

  /** The blob id of a path, or `undefined`. */
  blobId(path: string): string | undefined {
    return this.#blobs.get(checkRepoPath(path));
  }

  async read(path: string): Promise<Uint8Array | undefined> {
    const oid = this.blobId(path);
    if (oid === undefined) return undefined;
    this.#reader ??= openCatFile(this.#ctx);
    return this.#reader.read(oid);
  }

  /** Ends the `cat-file` process, if one was started. */
  async close(): Promise<void> {
    const reader = this.#reader;
    this.#reader = undefined;
    await reader?.close();
  }
}

/** The files of one commit. */
export class GitTreeStore extends BlobStore {
  readonly kind = 'git-tree';
  /** Full commit id */
  readonly commit: string;

  private constructor(ctx: GitContext, commit: string, blobs: ReadonlyMap<string, string>) {
    super(ctx, blobs);
    this.commit = commit;
  }

  /** Opens the tree of a revision; throws RT-002 (exit 3) when the revision does not exist. */
  static async open(ctx: GitContext, revision: string): Promise<GitTreeStore> {
    const commit = await resolveRef(ctx, revision);
    const entries = await lsTree(ctx, commit);
    const blobs = new Map(entries.filter((entry) => entry.type === 'blob').map((entry) => [entry.path, entry.oid]));
    return new GitTreeStore(ctx, commit, blobs);
  }
}

/** The staged content (index stage 0), which is exactly what the next commit holds. */
export class GitIndexStore extends BlobStore {
  readonly kind = 'git-index';
  /** Paths with unresolved conflict stages, sorted */
  readonly unmerged: readonly string[];

  private constructor(ctx: GitContext, blobs: ReadonlyMap<string, string>, unmerged: readonly string[]) {
    super(ctx, blobs);
    this.unmerged = unmerged;
  }

  static async open(ctx: GitContext): Promise<GitIndexStore> {
    const entries = await lsIndex(ctx);
    const merged = entries.filter((entry) => entry.stage === 0 && entry.mode !== '160000');
    const unmerged = new Set(entries.filter((entry) => entry.stage !== 0).map((entry) => entry.path));
    const blobs = new Map(merged.map((entry) => [entry.path, entry.oid]));
    return new GitIndexStore(ctx, blobs, [...unmerged].sort(codePointCompare));
  }
}
