/**
 * Optional worker pool for the tree load's YAML parsing (DD §7.4, E-27 TC-11). `loadTree` hands the texts of files
 * that are not in the parse cache to `parseAll`; results are identical to parsing on the main thread (the workers
 * run the same `parseYaml`/`toValue`), only faster on a many-core machine. Workers are started per call and
 * terminated after it. The worker module is TypeScript and is started with the `tsx` loader (POC: the bundled CLI
 * would ship it as a separate entry).
 */
import { Worker } from 'node:worker_threads';
import * as os from 'node:os';
import type { HeaderBlock } from '../yaml/header.ts';
import type { ParseDiagnostic } from '../yaml/parse.ts';

export interface ParseOutcome { ok: boolean; value?: unknown; header: HeaderBlock; diagnostics: ParseDiagnostic[] }

/**
 * Default worker count: 4 (E-27 TC-11 on 16 threads: 4 workers halve the load, 8 and 15 are no faster because the main
 * thread's deserialization of the values becomes the bottleneck, and every worker adds ~80 MiB), fewer on small hosts.
 */
export function defaultWorkers(): number { return Math.max(1, Math.min(4, (os.availableParallelism?.() ?? os.cpus().length) - 1)); }

export async function parseAll(texts: string[], workers = defaultWorkers(), batch = 256): Promise<ParseOutcome[]> {
  const out = new Array<ParseOutcome>(texts.length);
  const url = new URL('./parseWorker.ts', import.meta.url);
  const pool = Array.from({ length: Math.max(1, Math.min(workers, Math.ceil(texts.length / batch))) }, () => new Worker(url, { execArgv: ['--import', 'tsx'] }));
  let next = 0;
  try {
    await Promise.all(pool.map((w) => new Promise<void>((resolve, reject) => {
      const send = () => {
        if (next >= texts.length) { resolve(); return; }
        const start = next;
        next = Math.min(texts.length, next + batch);
        w.postMessage({ id: start, texts: texts.slice(start, next) });
      };
      w.on('message', (m: { id: number; out: ParseOutcome[] }) => { m.out.forEach((o, i) => { out[m.id + i] = o; }); send(); });
      w.on('error', reject);
      send();
    })));
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
  return out;
}
