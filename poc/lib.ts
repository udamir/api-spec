import { mkdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const POC_ROOT = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(POC_ROOT, '..');
const MEASURE_DIR = join(POC_ROOT, 'results', '.measure');

/** Record a measurement for an experiment; merged into poc/results/E-nn.json by the runner. */
export function measure(experiment: string, name: string, value: unknown): void {
  mkdirSync(MEASURE_DIR, { recursive: true });
  const f = join(MEASURE_DIR, `${experiment}.json`);
  const cur = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
  cur[name] = value;
  writeFileSync(f, JSON.stringify(cur, null, 2));
}

/** Record a finding (HLD/DD feedback, fallback evaluation, notes) for an experiment. */
export function note(experiment: string, text: string): void {
  mkdirSync(MEASURE_DIR, { recursive: true });
  const f = join(MEASURE_DIR, `${experiment}.notes.json`);
  const cur: string[] = existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : [];
  if (!cur.includes(text)) cur.push(text);
  writeFileSync(f, JSON.stringify(cur, null, 2));
}

export function tempDir(prefix = 'apicli-poc-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}
export function rmDir(d: string): void { rmSync(d, { recursive: true, force: true }); }
export function copyDir(src: string, dst: string): void { cpSync(src, dst, { recursive: true }); }

export function time<T>(fn: () => T): { value: T; ms: number } {
  const t = performance.now();
  const value = fn();
  return { value, ms: performance.now() - t };
}
export async function timeAsync<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const t = performance.now();
  const value = await fn();
  return { value, ms: performance.now() - t };
}
