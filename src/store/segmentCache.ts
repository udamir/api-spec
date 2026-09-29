/**
 * Segment cache (DD §6.10.5, Appendix B.5, M-39): `<baseDir>/v1/<runKey>/segment-<id>.ndjson`. Used by the lint cache
 * (`src/lint/cache.ts`) and the parse cache (`src/layout/parseCache.ts`).
 * Append-only NDJSON segments, loaded into memory at start; a run writes one new segment to a temporary file and
 * renames it on success, so a killed run leaves at most an ignored `*.tmp` file. Unparsable lines are skipped.
 * The cache never changes a result: keys include every input a cached result depends on.
 */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '../util/canon.ts';
import { boundary } from '../util/crashpoint.ts';

export class SegmentCache {
  private readonly entries = new Map<string, unknown>();
  private readonly pending = new Map<string, unknown>();
  readonly dir: string;
  stats = { hits: 0, misses: 0, loadedSegments: 0, skippedLines: 0 };

  /** `boundaryName` prefixes the crash-test boundaries (`<name>-write`, `<name>-rename`). */
  constructor(baseDir: string, readonly runKey: string, private readonly onBoundary?: (name: string) => void, private readonly boundaryName = 'cache') {
    this.dir = join(baseDir, 'v1', runKey);
    if (!existsSync(this.dir)) return;
    for (const name of readdirSync(this.dir).sort()) {
      if (!/^segment-[0-9a-f]+\.ndjson$/.test(name)) continue; // *.tmp from killed runs are ignored
      this.stats.loadedSegments++;
      for (const line of readFileSync(join(this.dir, name), 'utf8').split('\n')) {
        if (!line) continue;
        try {
          const rec = JSON.parse(line) as { k: string; v: unknown };
          if (typeof rec.k === 'string') this.entries.set(rec.k, rec.v);
        } catch { this.stats.skippedLines++; }
      }
    }
  }

  get<T>(key: string): T | undefined {
    if (this.entries.has(key)) { this.stats.hits++; return this.entries.get(key) as T; }
    this.stats.misses++;
    return undefined;
  }

  /** Presence test that does not count as a hit or miss. */
  has(key: string): boolean { return this.entries.has(key); }

  put(key: string, value: unknown): void {
    if (this.entries.has(key)) return;
    this.entries.set(key, value);
    this.pending.set(key, value);
  }

  /** Write the pending entries as one new segment: temporary file, fsync, rename. */
  flush(): void {
    if (!this.pending.size) return;
    mkdirSync(this.dir, { recursive: true });
    const body = [...this.pending].map(([k, v]) => JSON.stringify({ k, v })).join('\n') + '\n';
    const id = sha256(body).slice(0, 16);
    const final = join(this.dir, `segment-${id}.ndjson`);
    const tmp = `${final}.${process.pid}.tmp`;
    const fd = openSync(tmp, 'w');
    // write in two halves so a crash test can stop between them (a torn temporary segment)
    const half = Math.floor(body.length / 2);
    writeSync(fd, body.slice(0, half));
    this.onBoundary?.(`${this.boundaryName}-write`);
    boundary(`${this.boundaryName}-write`);
    writeSync(fd, body.slice(half));
    fsyncSync(fd);
    closeSync(fd);
    this.onBoundary?.(`${this.boundaryName}-rename`);
    renameSync(tmp, final);
    this.pending.clear();
  }
}

