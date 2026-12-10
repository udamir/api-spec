import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../support/gitSandbox.ts';
import { json, object } from '../support/json.ts';
import { tempDir } from '../support/tempDir.ts';
import {
  mainDriver,
  mergeRecord,
  parseDriverArgs,
  parseMarkerSize,
  runDriver,
  summary,
  type DriverOutcome,
} from '../../src/merge/driver.ts';
import { conflictId } from '../../src/merge/state.ts';

async function files(dir: string, texts: { base: string; current: string; incoming: string }): Promise<void> {
  await writeFile(join(dir, 'O'), texts.base);
  await writeFile(join(dir, 'A'), texts.current);
  await writeFile(join(dir, 'B'), texts.incoming);
}

async function stateFiles(path: string): Promise<string[]> {
  const state = object(json(await readFile(path, 'utf8')));
  return Object.keys(object(state['files']));
}

const ARGS = { base: 'O', current: 'A', incoming: 'B', markerSize: 7, inner: false } as const;

describe('parseDriverArgs', () => {
  it('reads positional files, the path, --inner and --marker-size in both forms', () => {
    expect(parseDriverArgs(['O', 'A', 'B'])).toEqual({
      base: 'O',
      current: 'A',
      incoming: 'B',
      markerSize: 7,
      inner: false,
    });
    expect(parseDriverArgs(['--inner', 'O', 'A', 'B', 'p.yaml', '--marker-size', '11'])).toEqual({
      base: 'O',
      current: 'A',
      incoming: 'B',
      path: 'p.yaml',
      markerSize: 11,
      inner: true,
    });
    expect(parseDriverArgs(['--marker-size=9', 'O', 'A', 'B'])?.markerSize).toBe(9);
  });

  it('refuses too few or too many files', () => {
    expect(parseDriverArgs(['O', 'A'])).toBeUndefined();
    expect(parseDriverArgs(['O', 'A', 'B', 'P', 'extra'])).toBeUndefined();
  });

  it('takes git’s default marker size for anything but a positive integer', () => {
    expect(parseMarkerSize('11')).toBe(11);
    expect(parseMarkerSize('0')).toBe(7);
    expect(parseMarkerSize('x')).toBe(7);
    expect(parseMarkerSize(undefined)).toBe(7);
  });
});

describe('runDriver outside a repository', () => {
  it('writes the clean result to the current file and exits 0', async () => {
    const dir = (await tempDir()).path;
    await files(dir, { base: 'a: 1\nb: 1\n', current: 'a: 2\nb: 1\n', incoming: 'a: 1\nb: 2\n' });
    const outcome = await runDriver({ ...ARGS, path: 'x.yaml' }, { cwd: dir, env: {} });
    expect(outcome).toMatchObject({ exitCode: 0, clean: true, path: 'x.yaml', operation: { kind: 'none' } });
    expect(await readFile(join(dir, 'A'), 'utf8')).toBe('a: 2\nb: 2\n');
  });

  it('writes markers and exits 1 on conflicts; the path defaults to the current file', async () => {
    const dir = (await tempDir()).path;
    await files(dir, { base: 'a: 1\n', current: 'a: 2\n', incoming: 'a: 3\n' });
    const outcome = await runDriver(ARGS, { cwd: dir, env: {} });
    expect(outcome.exitCode).toBe(1);
    expect(outcome.path).toBe('A');
    expect(outcome.conflicts.map((conflict) => conflict.rule)).toEqual(['MG-001']);
    expect(await readFile(join(dir, 'A'), 'utf8')).toBe(
      '<<<<<<< current\na: 2\n||||||| base\na: 1\n=======\na: 3\n>>>>>>> incoming\n',
    );
  });

  it('merges a side that does not parse with git merge-file (MG-009)', async () => {
    const dir = (await tempDir()).path;
    await files(dir, { base: 'a: [\nb: 1\n', current: 'a: [\nb: 2\n', incoming: 'a: [\nb: 3\n' });
    const outcome = await runDriver(ARGS, { cwd: dir, env: {} });
    expect(outcome).toMatchObject({ exitCode: 1, fallback: 'parse', clean: false });
    expect(await readFile(join(dir, 'A'), 'utf8')).toBe(
      'a: [\n<<<<<<< current\nb: 2\n||||||| base\nb: 1\n=======\nb: 3\n>>>>>>> incoming\n',
    );
    await files(dir, { base: 'x: [\nb: 1\n', current: 'x: [\nb: 2\n', incoming: 'x: [\nb: 1\n' });
    expect(await runDriver(ARGS, { cwd: dir, env: {} })).toMatchObject({ exitCode: 0, fallback: 'parse', clean: true });
  });

  it('falls back to the in-process line merge without git; the inner merge keeps base lines', async () => {
    const dir = (await tempDir()).path;
    const texts = { base: 'a: [\nb: 1\n', current: 'a: [\nb: 2\n', incoming: 'a: [\nb: 3\n' };
    await files(dir, texts);
    const missing = { cwd: dir, env: {}, git: join(dir, 'no-git') };
    expect(await runDriver(ARGS, missing)).toMatchObject({ exitCode: 1, fallback: 'parse' });
    expect(await readFile(join(dir, 'A'), 'utf8')).toContain('<<<<<<< current\nb: 2\n');
    await files(dir, texts);
    expect(await runDriver({ ...ARGS, inner: true }, { cwd: dir, env: {} })).toMatchObject({
      exitCode: 0,
      clean: true,
    });
    expect(await readFile(join(dir, 'A'), 'utf8')).toBe('a: [\nb: 1\n');
  });

  it('exits 1 without writing when an input cannot be read, or the result cannot be written', async () => {
    const dir = (await tempDir()).path;
    expect(await runDriver(ARGS, { cwd: dir, env: {} })).toMatchObject({ exitCode: 1, fallback: 'unreadable' });
    await files(dir, { base: 'a: 1\n', current: 'a: 1\n', incoming: 'a: 2\n' });
    await chmod(join(dir, 'A'), 0o444);
    expect(await runDriver(ARGS, { cwd: dir, env: {} })).toMatchObject({ exitCode: 1, fallback: 'internal' });
  });
});

describe('runDriver in a repository', () => {
  it('records the merge in the merge state, keyed by the operation', async () => {
    const sandbox = await gitSandbox();
    await files(sandbox.dir, { base: 'a: 1\n', current: 'a: 2\n', incoming: 'a: 3\n' });
    const head = 'a'.repeat(40);
    const env = { [`GITHEAD_${head}`]: 'other' };
    const outcome = await runDriver({ ...ARGS, path: 'schemas/x.yaml' }, { cwd: sandbox.dir, env });
    expect(outcome.operation).toEqual({ kind: 'merge', head });
    const statePath = join(sandbox.dir, '.git', 'aspec', 'merge-state.json');
    const state: unknown = JSON.parse(await readFile(statePath, 'utf8'));
    expect(state).toEqual({
      schema: 'aspec-merge-state/1',
      operation: { kind: 'merge', head },
      files: {
        'schemas/x.yaml': {
          clean: false,
          kind: 'schema',
          conflicts: [
            {
              id: conflictId('MG-001', 'schemas/x.yaml', '/a'),
              rule: 'MG-001',
              path: '/a',
              anchor: '/a',
              derived: false,
              lines: { start: 1, end: 7 },
              values: { base: 1, current: 2, incoming: 3 },
            },
          ],
          events: [],
        },
      },
    });
    await files(sandbox.dir, { base: 'b: 1\n', current: 'b: 2\n', incoming: 'b: 1\n' });
    await runDriver({ ...ARGS, path: 'schemas/y.yaml' }, { cwd: sandbox.dir, env });
    expect(await stateFiles(statePath)).toEqual(['schemas/x.yaml', 'schemas/y.yaml']);
    await runDriver({ ...ARGS, path: 'schemas/z.yaml' }, { cwd: sandbox.dir, env: {} });
    expect(await stateFiles(statePath)).toEqual(['schemas/z.yaml']);
  });

  it('swaps the roles during a rebase: current is the replayed commit (%B)', async () => {
    const sandbox = await gitSandbox();
    const rebase = join(sandbox.dir, '.git', 'rebase-merge');
    await mkdir(rebase, { recursive: true });
    await writeFile(join(rebase, 'head-name'), 'refs/heads/feature\n');
    await writeFile(join(rebase, 'done'), `pick ${'b'.repeat(40)} change\n`);
    await files(sandbox.dir, { base: 'a: 1\n', current: 'a: 2\n', incoming: 'a: 3\n' });
    const outcome = await runDriver(ARGS, { cwd: sandbox.dir, env: {} });
    expect(outcome.operation).toEqual({ kind: 'rebase', head: 'b'.repeat(40) });
    expect(await readFile(join(sandbox.dir, 'A'), 'utf8')).toBe(
      '<<<<<<< current\na: 3\n||||||| base\na: 1\n=======\na: 2\n>>>>>>> incoming\n',
    );
  });

  it('does not record an inner merge, and survives an unwritable state', async () => {
    const sandbox = await gitSandbox();
    await files(sandbox.dir, { base: 'a: 1\n', current: 'a: 2\n', incoming: 'a: 3\n' });
    expect(await runDriver({ ...ARGS, inner: true }, { cwd: sandbox.dir, env: {} })).toMatchObject({ exitCode: 0 });
    await writeFile(join(sandbox.dir, '.git', 'aspec'), 'not a folder');
    await files(sandbox.dir, { base: 'a: 1\n', current: 'a: 2\n', incoming: 'a: 1\n' });
    expect(await runDriver(ARGS, { cwd: sandbox.dir, env: {} })).toMatchObject({ exitCode: 0 });
  });
});

describe('mainDriver', () => {
  it('prints the usage and exits 1 for malformed arguments', async () => {
    const lines: string[] = [];
    expect(await mainDriver(['O'], { cwd: '.', env: {}, stderr: (text) => lines.push(text) })).toBe(1);
    expect(lines.join('')).toMatch(/^usage: aspec-merge-file/);
  });

  it('exits 0 silently when clean, 1 with a summary on conflicts', async () => {
    const dir = (await tempDir()).path;
    const lines: string[] = [];
    const io = { cwd: dir, env: {}, stderr: (text: string) => lines.push(text) };
    await files(dir, { base: 'a: 1\n', current: 'a: 2\n', incoming: 'a: 1\n' });
    expect(await mainDriver(['O', 'A', 'B', 'x.yaml'], io)).toBe(0);
    expect(lines).toEqual([]);
    await files(dir, { base: 'a: 1\n', current: 'a: 2\n', incoming: 'a: 3\n' });
    expect(await mainDriver(['O', 'A', 'B', 'x.yaml'], io)).toBe(1);
    expect(lines).toEqual(['aspec-merge-file: x.yaml: 1 conflict(s)\n']);
  });
});

describe('summary and mergeRecord', () => {
  const outcome: DriverOutcome = {
    exitCode: 1,
    path: 'x.yaml',
    clean: false,
    fallback: 'markers',
    conflicts: [],
    events: [{ path: '/a', detail: 'paired', side: 'current' }],
    operation: { kind: 'none' },
  };

  it('describes a fallback', () => {
    expect(summary(outcome)).toBe('x.yaml: merged line by line (markers); conflicts remain');
  });

  it('strips terminal controls and line breaks from the path (code-002)', () => {
    const path = `a\u001b]0;owned\u0007b\u001b[31m\nc\td\u202e.yaml`;
    const conflicted: DriverOutcome = {
      exitCode: 1,
      path,
      clean: false,
      conflicts: [],
      events: [],
      operation: { kind: 'none' },
    };
    expect(summary(conflicted)).toBe('ab c d.yaml: 0 conflict(s)');
    expect(summary({ ...conflicted, fallback: 'markers' })).toBe(
      'ab c d.yaml: merged line by line (markers); conflicts remain',
    );
  });

  it('records the fallback and the events', () => {
    expect(mergeRecord(outcome)).toEqual({
      clean: false,
      fallback: 'markers',
      conflicts: [],
      events: [{ rule: 'MG-011', path: '/a', detail: 'paired', side: 'current' }],
    });
  });
});
