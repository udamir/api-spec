/** `apicli template diff [operationId…]` (HLD §5.1, DD §6.16). */
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { templateDiff } from '../../scaffold/templateDiff.ts';
import { loadWorkspace, report } from '../context.ts';
import type { Report } from '../../report/envelope.ts';
import type { Cli } from '../main.ts';

export async function templateDiffCommand(dir: string, ops: string[], args: string[]): Promise<Report> {
  const ws = await loadWorkspace(resolve(dir));
  const entries = templateDiff(ws.tree, ops);
  for (const e of entries) if (e.diff) process.stderr.write(e.diff);
  return report({ command: 'template diff', arguments: args, findings: [], sourceDigest: ws.sourceDigest, manifestDigest: ws.manifestDigest, extra: { data: { templateDiff: entries } } });
}

export function register(program: Command, cli: Cli): void {
  const t = program.command('template').description('template tools');
  t.command('diff [operationIds...]').description('marked parts that differ from the current template')
    .option('--dir <dir>', 'repository directory', '.')
    .option('--report <spec>', 'report formats')
    .action(async (ops: string[], o: { dir?: string; report?: string }) => {
      await cli.run('template diff', o.report, () => templateDiffCommand(o.dir ?? '.', ops ?? [], cli.args));
    });
}
