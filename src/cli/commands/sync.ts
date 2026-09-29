/**
 * `apicli sync [input]` — the POC entry for `apicli split --sync` (HLD §3.1, §3.3). Track D3.
 * When Track A3 registers `split`, its `--sync` flag should call `runSync` with the same options.
 */
import type { Command } from 'commander';
import type { Cli } from '../main.ts';
import { report, UsageError } from '../context.ts';
import type { ExitCondition } from '../../report/types.ts';
import { runSync, type SyncResult } from '../../split/sync/index.ts';
import { loadManifest } from '../../layout/manifest.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

interface SyncCliOpts { dir?: string; rebaseline?: boolean; baseFile?: string; match?: string[]; dryRun?: boolean; verifyRecord?: boolean; report?: string }

const CONDITION: Record<number, ExitCondition> = { 0: 'success', 1: 'findings', 2: 'config', 3: 'missing', 7: 'merge-conflicts' };

export function syncData(r: SyncResult): Record<string, unknown> {
  return {
    status: r.status, message: r.message, files: r.files, conflicts: r.conflicts, groups: r.groups, migrations: r.migrations, operationRenames: r.operationRenames,
    matches: r.matches, gate: r.gate ? { ok: r.gate.ok, differences: r.gate.differences, counts: r.gate.counts } : undefined, newBase: r.newBase, record: r.record,
    stateKey: r.stateKey, rebaseline: r.rebaseline, verify: r.verify, events: r.events.filter((e) => e.rule === 'MG-011'),
  };
}

export function register(program: Command, cli: Cli): void {
  program.command('sync [input]').description('split --sync: update the tree from a new upstream contract (three-way merge)')
    .option('--dir <dir>', 'repository directory', '.')
    .option('--rebaseline', 're-derive the base tree with the running split profile first (P-10)')
    .option('--base-file <file>', 'recover a lost base from the old upstream contract (raw digest must match the record)')
    .option('--match <pair...>', 'settle an ambiguous match: <base-file>=<tree-file>')
    .option('--dry-run', 'run everything, write only the report (probes the base store)')
    .option('--verify-record', 'with --dry-run: check that the sync reproduces the recorded post-sync tree digest')
    .option('--report <spec>', 'report formats')
    .action(async (input: string | undefined, o: SyncCliOpts) => {
      await cli.run('split --sync', o.report, async () => {
        const cwd = resolve(o.dir ?? '.');
        let inp = input;
        if (!inp) {
          const mp = join(cwd, 'apispectree.yaml');
          inp = existsSync(mp) ? loadManifest(readFileSync(mp, 'utf8')).manifest?.split.input : undefined;
        }
        if (!inp) throw new UsageError('no input: give <input> or set split.input in the manifest');
        if (o.verifyRecord && !o.dryRun) throw new UsageError('--verify-record needs --dry-run');
        const match = (o.match ?? []).map((m) => { const i = m.indexOf('='); if (i < 0) throw new UsageError(`--match needs <base-file>=<tree-file>: ${m}`); return [m.slice(0, i), m.slice(i + 1)] as [string, string]; });
        const r = await runSync({ cwd, input: inp, ...(o.baseFile ? { baseFile: o.baseFile } : {}), ...(match.length ? { match } : {}), ...(o.rebaseline ? { rebaseline: true } : {}), ...(o.dryRun ? { dryRun: true } : {}), ...(o.verifyRecord ? { verifyRecord: true } : {}) });
        return report({ command: 'split --sync', arguments: cli.args, findings: r.findings, conditions: [CONDITION[r.exitCode] ?? 'internal'], extra: { data: syncData(r) } });
      });
    });
}
