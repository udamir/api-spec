/**
 * Parse cache (E-27 mitigation, DD §6.10.5 extended to the tree load): the result of parsing one tree file — its value
 * and header — keyed by the sha256 of the file bytes, so a warm `check` (and the `--staged`/`--changed-since` path)
 * reads files but does not re-parse unchanged ones. Stored as segments under `<cacheDir>/parse/v1/<key>/` with the
 * segment store of the lint cache; the key covers the apicli version, the YAML library and the parser revision.
 *
 * Only clean parses are cached (no diagnostics): a file with IN-00x diagnostics is always re-parsed, so findings,
 * ranges and messages are exactly those of an uncached run (`--no-cache` equivalence, E-15 TC-11).
 */
import { createRequire } from 'node:module';
import { sha256 } from '../util/canon.ts';
import { SegmentCache } from '../store/segmentCache.ts';
import type { HeaderBlock } from '../yaml/header.ts';
import { APICLI_VERSION } from '../report/envelope.ts';
import { join } from 'node:path';

/** Bump when parseYaml/toValue/splitHeader change what they produce. */
const PARSER_REVISION = 1;
const YAML_VERSION = (() => { try { return (createRequire(import.meta.url)('yaml/package.json') as { version: string }).version; } catch { return 'unknown'; } })();

export interface ParseEntry { value: unknown; header: HeaderBlock }

export interface ParseCacheLike {
  get(fileSha256: string): ParseEntry | undefined;
  put(fileSha256: string, e: ParseEntry): void;
  has(fileSha256: string): boolean;
  flush(): void;
  readonly stats: { hits: number; misses: number };
}

export class ParseCache implements ParseCacheLike {
  private readonly seg: SegmentCache;
  constructor(cacheDir: string) {
    this.seg = new SegmentCache(join(cacheDir, 'parse'), sha256(JSON.stringify([APICLI_VERSION, YAML_VERSION, PARSER_REVISION])).slice(0, 32), undefined, 'parse-cache');
  }
  get stats() { return this.seg.stats; }
  get(fileSha256: string): ParseEntry | undefined { return this.seg.get<ParseEntry>(fileSha256); }
  put(fileSha256: string, e: ParseEntry): void { this.seg.put(fileSha256, e); }
  has(fileSha256: string): boolean { return this.seg.has(fileSha256); }
  flush(): void { this.seg.flush(); }
}
