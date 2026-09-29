/**
 * Parse worker (E-27 TC-11): parses a batch of tree file texts with the same `parseYaml`/`toValue` as the main thread
 * and returns what `loadTree` keeps (value, header, diagnostics); ASTs never cross the thread boundary.
 */
import { parentPort } from 'node:worker_threads';
import { parseYaml, toValue } from '../yaml/parse.ts';
import type { ParseOutcome } from './parsePool.ts';

parentPort!.on('message', (msg: { id: number; texts: string[] }) => {
  const out: ParseOutcome[] = msg.texts.map((text) => {
    const p = parseYaml(text);
    return { ok: p.ok, header: p.header, diagnostics: p.diagnostics, ...(p.ok ? { value: toValue(p) } : {}) };
  });
  parentPort!.postMessage({ id: msg.id, out });
});
