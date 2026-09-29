/**
 * Test helpers shared by E-05, E-06, E-08 and E-12 (Track A3).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect } from 'vitest';
import { MemoryStore } from '../../src/store/store.ts';
import { parseYaml, toValue } from '../../src/yaml/parse.ts';
import { splitPlanner, runSplitGate } from '../../src/split/split.ts';
import { selfCheck } from '../../src/split/verify.ts';
import type { SplitOptions, SplitResult } from '../../src/split/types.ts';
import { note } from '../lib.ts';

export const ROOT = 'api';

/** Load a fixture: a single file (becomes `in/openapi.yaml`) or a directory (copied under `in/`, entry `in/openapi.yaml`). */
export function fixtureStore(path: string): MemoryStore {
  const st = statSync(path);
  if (st.isFile()) return new MemoryStore({ 'in/openapi.yaml': readFileSync(path, 'utf8') });
  const files: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else files[`in/${relative(path, p).split('\\').join('/')}`] = readFileSync(p, 'utf8');
    }
  };
  walk(path);
  return new MemoryStore(files);
}

export async function split(path: string, opts: SplitOptions = {}): Promise<SplitResult> {
  return splitPlanner({ store: fixtureStore(path), entry: 'in/openapi.yaml' }, { asOf: '2026-09-28', ...opts });
}

export interface TreeFileView { value: Record<string, unknown>; links: { kind: string; target: string }[]; text: string }

/** Parsed view of a planned tree file (tree-relative path). */
export function tf(r: SplitResult, rel: string): TreeFileView {
  const text = r.files.get(rel === 'apispectree.yaml' ? rel : `${ROOT}/${rel}`);
  if (text === undefined) throw new Error(`no planned file ${rel}; have:\n${[...r.files.keys()].join('\n')}`);
  const p = parseYaml(text);
  return { value: toValue(p) as Record<string, unknown>, links: p.header.links.map((l) => ({ kind: l.kind, target: l.target })), text };
}

export function has(r: SplitResult, rel: string): boolean {
  return r.files.has(`${ROOT}/${rel}`);
}

export function treeFiles(r: SplitResult, prefix = ''): string[] {
  return [...r.files.keys()].filter((k) => k.startsWith(`${ROOT}/${prefix}`)).map((k) => k.slice(ROOT.length + 1));
}

let gateModule: boolean | undefined;
export async function gateAvailable(): Promise<boolean> {
  if (gateModule === undefined) gateModule = await import('../../src/compare/gates.ts').then(() => true, () => false);
  return gateModule;
}

/**
 * Own structural check (tree loads with zero findings, every operation dereferences like the input) and the
 * round-trip gate through Track A2's runGate when available.
 */
export async function expectRoundTrip(r: SplitResult, experiment: string, opts: { gate?: boolean } = {}): Promise<void> {
  expect(r.stopped).toBeUndefined();
  const sc = await selfCheck(r);
  expect(sc.treeFindings.map((f) => `${f.rule} ${f.location.file} ${f.message.text}`)).toEqual([]);
  expect(sc.differences).toEqual([]);
  if (opts.gate === false) return;
  if (!(await gateAvailable())) { note(experiment, 'Round-trip gate assertions skipped: src/compare/gates.ts not available in this run.'); return; }
  const g = await runSplitGate(r);
  expect(g?.differences ?? []).toEqual([]);
  expect(g?.ok).toBe(true);
}

export function plannedOf<T extends SplitResult['planned'][number]['type']>(r: SplitResult, type: T): Extract<SplitResult['planned'][number], { type: T }>[] {
  return r.planned.filter((p) => p.type === type) as Extract<SplitResult['planned'][number], { type: T }>[];
}
