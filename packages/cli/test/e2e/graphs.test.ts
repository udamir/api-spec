/**
 * Reference graphs through the built CLI with a bounded heap (performance-001, -002, -003): trees whose compositions
 * meet the same schemas along many reference paths (a reference cycle through `allOf`, a DAG of `allOf`s, a long
 * chain) are checked, bundled and changed within a stated time and memory bound, with the same verdict every time.
 * Before the bounded merge, `check` on the 16-schema ring ran out of memory at 4.3 GB and the 50-schema DAG overflowed
 * the stack in `bundle`. The contracts come from the performance verifier's cyclic generator.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { ensureBuilt, runBuilt, type BuiltRun } from '../support/builtCli.ts';
import { cyclicContract, type CyclicFeature } from '../support/cyclic.ts';
import { gitSandbox, type GitSandbox } from '../support/gitSandbox.ts';
import type { ChangeGroup } from '../../src/migrate/index.ts';
import { INIT_LAYOUT } from '../load/openapi.ts';
import { migrationText } from '../support/migrate.ts';

/** The memory bound: a 768 MB V8 heap (the process dies with a heap OOM above it). */
const HEAP = { NODE_OPTIONS: '--max-old-space-size=768' };
/** The time bound of one command. */
const SECONDS = 60;

interface Case {
  readonly features: readonly CyclicFeature[];
  readonly n: number;
}

async function imported(features: readonly CyclicFeature[], n: number): Promise<GitSandbox> {
  const repo = await gitSandbox();
  await writeFile(join(repo.dir, 'graph.json'), JSON.stringify(cyclicContract(features, n)));
  const init = await runBuilt(['init', 'graph.json', ...INIT_LAYOUT, '--report', 'json'], repo.dir, HEAP);
  expect(init.exitCode, init.stderr).toBe(0);
  await repo.commit('init');
  return repo;
}

async function bounded(args: readonly string[], cwd: string): Promise<BuiltRun> {
  const started = performance.now();
  const run = await runBuilt([...args, '--report', 'json'], cwd, HEAP);
  expect((performance.now() - started) / 1000, `${args.join(' ')} took too long`).toBeLessThan(SECONDS);
  expect(run.report, `${args.join(' ')}: no report (exit ${run.exitCode}) ${run.stderr.slice(0, 400)}`).toBeDefined();
  expect(run.stderr).not.toContain('heap out of memory');
  expect(run.report?.findings.some((finding) => finding.rule.startsWith('RT-'))).toBe(false);
  return run;
}

function composition(run: BuiltRun): string[] {
  return (run.report?.findings ?? [])
    .filter((finding) => finding.rule.startsWith('BD-'))
    .map((finding) => `${finding.rule} ${finding.location.file} ${finding.location.pointer}`);
}

const CASES: readonly Case[] = [
  { features: ['ring', 'chord', 'allof'], n: 16 },
  { features: ['ring', 'chord', 'self', 'allof'], n: 20 },
  { features: ['dag', 'allof'], n: 50 },
  { features: ['chain', 'allof'], n: 160 },
];

describe('reference graphs within a time and memory bound', () => {
  beforeAll(() => {
    ensureBuilt();
  });

  for (const { features, n } of CASES)
    it(`checks, bundles and applies ${features.join('+')} with ${n} schemas the same way every time`, async () => {
      const repo = await imported(features, n);
      const check = await bounded(['check'], repo.dir);
      expect(check.exitCode).toBe(1);
      const findings = composition(check);
      expect(findings.length).toBeGreaterThan(0);
      expect(findings.length).toBeLessThanOrEqual(2 * n + 1);
      expect(composition(await bounded(['check', '--no-cache'], repo.dir))).toEqual(findings);
      const bundle = await bounded(['bundle', '--out-dir', 'dist'], repo.dir);
      expect([bundle.exitCode, composition(bundle)]).toEqual([1, findings]);
      await bounded(['fix', '--plan'], repo.dir);
      expect((await runBuilt(['migration', 'new', 'CYC-1', 'A note'], repo.dir, HEAP)).exitCode).toBe(0);
      const note: ChangeGroup = {
        file: 'schemas/Node0.yaml',
        add: [{ path: '/properties/note', value: { type: 'string', maxLength: 64 } }],
      };
      await writeFile(join(repo.dir, 'migrations/CYC-1.yaml'), migrationText('CYC-1', await repo.rev(), [note]));
      await bounded(['migration', 'apply'], repo.dir);
    });
});
