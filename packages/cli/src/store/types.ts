/** File store contracts. Paths are repository-relative, `/`-separated and canonical (see `checkRepoPath`). */

export type StoreKind = 'fs' | 'memory' | 'git-tree' | 'git-index';

/** Read access to a set of files: a directory, a commit, the index or memory. */
export interface FileStore {
  readonly kind: StoreKind;
  /** Every file under the folder `prefix` (`''` for all), sorted by code point. */
  list(prefix?: string): Promise<readonly string[]>;
  /** File content, or `undefined` when the file does not exist. The bytes must not be mutated. */
  read(path: string): Promise<Uint8Array | undefined>;
}

/** A store that can also be written. Writes are atomic per file. */
export interface WritableStore extends FileStore {
  write(path: string, content: string | Uint8Array): Promise<void>;
  /** Deletes a file; deleting a missing file does nothing. */
  remove(path: string): Promise<void>;
}

export interface FileEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}
