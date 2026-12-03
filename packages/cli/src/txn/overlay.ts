/**
 * The overlay store (AD §11.4: "stage in an overlay"): writes and deletes staged in memory over a base store. Reads see
 * the staged state; the base is never touched. The staged changes are what a transaction commits.
 */
import { checkRepoPath, underPrefix, type FileStore, type WritableStore } from '../store/index.ts';
import { codePointCompare, sha256, type Sha256 } from '../util/index.ts';

/** A staged file: new content, or `null` for a deletion. */
export interface StagedChange {
  readonly path: string;
  readonly bytes: Uint8Array | null;
}

/** A planned file operation with the hashes before and after (AD §16.6 plans). */
export interface PlannedFile {
  readonly path: string;
  readonly action: 'create' | 'update' | 'delete';
  readonly before: Sha256 | null;
  readonly after: Sha256 | null;
}

const ENCODER = new TextEncoder();

export class OverlayStore implements WritableStore {
  readonly kind = 'memory';
  readonly base: FileStore;
  readonly #staged = new Map<string, Uint8Array | null>();

  constructor(base: FileStore) {
    this.base = base;
  }

  async list(prefix = ''): Promise<readonly string[]> {
    const inside = underPrefix(prefix);
    const files = new Set((await this.base.list(prefix)).filter((path) => this.#staged.get(path) !== null));
    for (const [path, bytes] of this.#staged) if (bytes !== null && inside(path)) files.add(path);
    return [...files].sort(codePointCompare);
  }

  async read(path: string): Promise<Uint8Array | undefined> {
    const staged = this.#staged.get(checkRepoPath(path));
    if (staged === null) return undefined;
    return staged ?? this.base.read(path);
  }

  async write(path: string, content: string | Uint8Array): Promise<void> {
    this.#staged.set(
      checkRepoPath(path),
      typeof content === 'string' ? ENCODER.encode(content) : Uint8Array.from(content),
    );
  }

  async remove(path: string): Promise<void> {
    this.#staged.set(checkRepoPath(path), null);
  }

  /** The staged changes in path order (a write that equals the base, or a delete of a missing file, is dropped). */
  async changes(): Promise<readonly StagedChange[]> {
    const entries = [...this.#staged].sort(([a], [b]) => codePointCompare(a, b));
    const effective = await Promise.all(
      entries.map(async ([path, bytes]) => {
        const before = await this.base.read(path);
        const same = bytes === null ? before === undefined : before !== undefined && sha256(before) === sha256(bytes);
        return same ? [] : [{ path, bytes }];
      }),
    );
    return effective.flat();
  }

  /** The changes as planned operations with before and after hashes. */
  async plan(): Promise<readonly PlannedFile[]> {
    const changes = await this.changes();
    return Promise.all(
      changes.map(async ({ path, bytes }): Promise<PlannedFile> => {
        const before = await this.base.read(path);
        const action = bytes === null ? 'delete' : before === undefined ? 'create' : 'update';
        return {
          path,
          action,
          before: before === undefined ? null : sha256(before),
          after: bytes === null ? null : sha256(bytes),
        };
      }),
    );
  }
}
