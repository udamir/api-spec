/** Shared Track C test helpers (E-13 … E-17, E-28). */
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { MemoryStore, FsStore, sourceDigest } from '../../src/store/store.ts';
import { loadTree, type Tree } from '../../src/layout/tree.ts';
import { serializeValue } from '../../src/yaml/serialize.ts';
import { sampleTreeFiles } from '../../test/harness/sampleTree.ts';
import { REPO_ROOT } from '../lib.ts';
import type { LinkKind } from '../../src/yaml/header.ts';

export const A = (rel: string) => `api/${rel}`;
export const op = (route: string, extra: Record<string, unknown> = {}) => serializeValue({ 'x-apispectree-route': route, responses: { '200': { description: 'ok' } }, ...extra }, 'Operation');
export const schema = (v: unknown, links: { kind: LinkKind; target: string }[] = []) => serializeValue(v, 'Schema', { links });

export function files(extra: Record<string, string | null> = {}): Record<string, string> {
  const f: Record<string, string> = { ...sampleTreeFiles() };
  for (const [k, v] of Object.entries(extra)) { if (v === null) delete f[k]; else f[k] = v; }
  return f;
}

export async function memTree(extra: Record<string, string | null> = {}): Promise<Tree> {
  return loadTree(new MemoryStore(files(extra)));
}

export function writeFiles(dir: string, f: Record<string, string>): void {
  for (const [p, t] of Object.entries(f)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), t); }
}

export function readAll(dir: string, sub = ''): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const e of readdirSync(join(dir, rel))) {
      if (e === '.apispectree' || e === '.git') continue;
      const r = rel ? `${rel}/${e}` : e;
      if (statSync(join(dir, r)).isDirectory()) walk(r); else out[r] = readFileSync(join(dir, r), 'utf8');
    }
  };
  if (existsSync(join(dir, sub))) walk(sub);
  return out;
}

export async function fsTree(dir: string): Promise<Tree> { return loadTree(new FsStore(dir)); }
export async function digest(dir: string): Promise<string> { return sourceDigest(new FsStore(dir), 'api', 'apispectree.yaml'); }

/** Line (1-based) of the first line containing `needle`, searching after `after` if given. */
export function lineOf(text: string, needle: string, after?: string): number {
  const lines = text.split('\n');
  let start = 0;
  if (after) start = lines.findIndex((l) => l.includes(after));
  const i = lines.findIndex((l, k) => k >= start && l.includes(needle));
  return i + 1;
}

export interface ChildResult { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; paused?: string }

/** Run the CLI as a child process (node + tsx). With `killAt`, SIGKILL the child when it announces that boundary. */
export function runCli(args: string[], o: { cwd?: string; env?: Record<string, string>; killAt?: string; timeoutMs?: number } = {}): Promise<ChildResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', join(REPO_ROOT, 'src/cli/main.ts'), ...args], {
      cwd: o.cwd ?? REPO_ROOT, env: { ...process.env, ...(o.killAt ? { APICLI_PAUSE_AT: o.killAt } : {}), ...o.env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let paused: string | undefined;
    const timer = setTimeout(() => child.kill('SIGKILL'), o.timeoutMs ?? 120_000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => {
      stderr += d;
      const m = /APICLI_PAUSED (\S+)/.exec(stderr);
      if (m && !paused) { paused = m[1]; child.kill('SIGKILL'); }
    });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout, stderr, ...(paused ? { paused } : {}) }); });
  });
}
