/**
 * Reference graphs end to end through the CLI: reference loops (cycles-05, cycles-06) are a finding with a location and
 * the same exit code in check, bundle, migration apply and capture, never an internal error.
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { modelFile, treeDir, withFiles } from '../../../test/support/lint.ts';
import { migrationText, ordersRepo } from '../../../test/support/migrate.ts';
import { runCli, type CliRun } from '../../../test/support/runCli.ts';
import { ordersFiles } from '../../../test/support/tree.ts';
import type { ChangeGroup } from '../../migrate/index.ts';

function located(run: CliRun): string[] {
  return (run.report?.findings ?? [])
    .filter((finding) => finding.level === 'E')
    .map(
      (finding) => `${finding.rule} ${finding.message.template} ${finding.location.file} ${finding.location.pointer}`,
    );
}

function failedStages(run: CliRun): string[] {
  return (run.report?.coverage ?? []).filter((entry) => entry.state === 'failed').map((entry) => entry.stage);
}

const LOOP = 'RF-002 loop schemas/Money.yaml /v1.0/$ref';

describe('reference loops (cycles-05, cycles-06)', () => {
  const looped = withFiles(ordersFiles('shared'), { 'schemas/Money.yaml': modelFile({ $ref: './Money.yaml#/v1.0' }) });

  it('check reports the loop with its location and exits 1, every stage completed or blocked', async () => {
    const dir = await treeDir(looped);
    const check = await runCli(['check', '--report', 'json'], dir);
    expect(check.exitCode).toBe(1);
    expect(located(check)).toEqual([LOOP]);
    expect(failedStages(check)).toEqual([]);
    const rf = await runCli(['check', '--rules', 'RF', '--report', 'json'], dir);
    expect([rf.exitCode, located(rf)]).toEqual([1, [LOOP]]);
  });

  it('bundle refuses with the same finding, with and without --skip-check, and prints no exception', async () => {
    const dir = await treeDir(looped);
    for (const extra of [[], ['--skip-check']]) {
      const bundle = await runCli(['bundle', '--out-dir', 'dist', ...extra, '--report', 'json'], dir);
      expect(bundle.exitCode).toBe(1);
      expect(located(bundle)).toEqual([LOOP]);
      expect(bundle.stderr).toBe('');
    }
  });

  it('migration apply and capture refuse a loop through the tree finding (exit 1), not as a planner defect', async () => {
    const repo = await ordersRepo();
    expect((await runCli(['migration', 'new', 'LB-46', 'Loop'], repo.dir)).exitCode).toBe(0);
    const selfAlias: ChangeGroup = {
      file: 'schemas/Schedule.yaml',
      remove: [{ path: '/type' }, { path: '/required' }, { path: '/properties' }],
      add: [{ path: '/$ref', value: './Schedule.yaml' }],
    };
    const newLoop: ChangeGroup = { file: 'schemas/Loop.yaml', new: true, content: { $ref: './Loop.yaml' } };
    for (const changes of [[selfAlias], [newLoop]]) {
      await writeFile(join(repo.dir, 'migrations/LB-46.yaml'), migrationText('LB-46', repo.base, changes));
      const apply = await runCli(['migration', 'apply', '--report', 'json'], repo.dir);
      expect(apply.exitCode).toBe(1);
      expect(located(apply).filter((line) => line.startsWith('RF-002 loop'))).toHaveLength(1);
      expect(located(apply).some((line) => line.startsWith('RT-'))).toBe(false);
    }
    await writeFile(join(repo.dir, 'migrations/LB-46.yaml'), migrationText('LB-46', repo.base, []));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    await writeFile(join(repo.dir, 'schemas/Schedule.yaml'), modelFile({ $ref: './Schedule.yaml#/v1.0' }));
    const capture = await runCli(['migration', 'capture', '--report', 'json'], repo.dir);
    expect(capture.exitCode).toBe(1);
    expect(located(capture).filter((line) => line.startsWith('RF-002 loop schemas/Schedule.yaml'))).toHaveLength(1);
    expect(located(capture).some((line) => line.startsWith('RT-'))).toBe(false);
  });
});
