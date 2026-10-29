/** Writes a generated TS package, type-checks it with tsc and loads it (bundled with esbuild) for E-47 and E-49. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { REPO_ROOT } from '../lib.ts';
import type { TsPackage } from '../../src/codegen/ts.ts';

export function writePackage(pkg: TsPackage, dir: string): void {
  for (const [f, t] of Object.entries(pkg.files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), t); }
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', strict: true, noEmit: true, lib: ['ES2022', 'DOM'], skipLibCheck: true, types: [] }, include: ['**/*.ts'] }));
}

/** `tsc --noEmit` over the package (and extra test files in it); returns the diagnostics text ('' when clean). */
export function typecheck(dir: string): string {
  try { execFileSync(join(REPO_ROOT, 'node_modules', '.bin', 'tsc'), ['-p', dir], { encoding: 'utf8' }); return ''; } catch (e) { return String((e as { stdout?: string }).stdout ?? e); }
}

/** Bundle `entry` (relative to dir) to one ESM file and import it. */
export async function loadModule<T = Record<string, unknown>>(dir: string, entry = 'index.ts'): Promise<T> {
  const out = join(dir, `.bundle-${entry.replace(/[^a-z0-9]/gi, '_')}.mjs`);
  await build({ entryPoints: [join(dir, entry)], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'silent' });
  return import(pathToFileURL(out).href) as Promise<T>;
}
