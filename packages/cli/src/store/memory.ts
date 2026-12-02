/** An in-memory store: tests, overlays and expected trees computed without touching disk. */
import { codePointCompare } from '../util/index.ts';
import { checkRepoPath, underPrefix } from './path.ts';
import type { WritableStore } from './types.ts';

const ENCODER = new TextEncoder();

function toBytes(content: string | Uint8Array): Uint8Array {
  return typeof content === 'string' ? ENCODER.encode(content) : Uint8Array.from(content);
}

export class MemoryStore implements WritableStore {
  readonly kind = 'memory';
  readonly #files = new Map<string, Uint8Array>();

  /** A store holding these files (string content is UTF-8 encoded). */
  constructor(files: Readonly<Record<string, string | Uint8Array>> = {}) {
    for (const [path, content] of Object.entries(files)) this.#files.set(checkRepoPath(path), toBytes(content));
  }

  async list(prefix = ''): Promise<readonly string[]> {
    const inside = underPrefix(prefix);
    return [...this.#files.keys()].filter(inside).sort(codePointCompare);
  }

  async read(path: string): Promise<Uint8Array | undefined> {
    return this.#files.get(checkRepoPath(path));
  }

  async write(path: string, content: string | Uint8Array): Promise<void> {
    this.#files.set(checkRepoPath(path), toBytes(content));
  }

  async remove(path: string): Promise<void> {
    this.#files.delete(checkRepoPath(path));
  }
}
