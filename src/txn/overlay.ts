import { codePointCompare } from '../util/canon.ts';
import type { FileStore, RepoPath } from '../store/store.ts';

/** In-memory overlay of planned outputs on a base snapshot (DD §6.12.1 step 3). Nothing touches the disk. */
export class OverlayStore implements FileStore {
  readonly kind = 'memory' as const;
  constructor(readonly base: FileStore, readonly overlay: Map<RepoPath, string | null>) {}
  async list(prefix: RepoPath): Promise<RepoPath[]> {
    const p = prefix === '' ? '' : prefix.replace(/\/$/, '') + '/';
    const set = new Set((await this.base.list(prefix)).filter((x) => this.overlay.get(x) !== null));
    for (const [k, v] of this.overlay) if (v !== null && k.startsWith(p)) set.add(k);
    return [...set].sort(codePointCompare);
  }
  async read(path: RepoPath): Promise<Uint8Array | undefined> {
    if (this.overlay.has(path)) { const v = this.overlay.get(path); return v === null || v === undefined ? undefined : Buffer.from(v, 'utf8'); }
    return this.base.read(path);
  }
}
