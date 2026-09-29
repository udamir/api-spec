/** `apicli move --name` (HLD §5.1, DD §6.16): gate `planned` with rename changes. */
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { buildGraph } from '../../graph/graph.ts';
import { runCheck } from '../../lint/check.ts';
import { planMove } from '../../scaffold/move.ts';
import { buildTxnPlan } from '../../txn/plan.ts';
import type { Report } from '../../report/envelope.ts';
import { addEngineOption, loadWorkspace, report, UsageError } from '../context.ts';
import { executePlan, recoverFirst, type ExecuteOutput } from '../txnCommand.ts';
import type { Cli } from '../main.ts';
import { PRIMARY_ENGINE } from '../../lint/runner.ts';

export interface MoveCliOpts { name: string; cascade?: boolean; plan?: boolean; write?: boolean; dir?: string; report?: string; engine?: 'spectral' | 'redocly' | 'none' }

export async function moveCommand(dir: string, target: string, o: MoveCliOpts, args: string[]): Promise<ExecuteOutput | { report: Report }> {
  if (!!o.plan === !!o.write) throw new UsageError('give exactly one of --plan and --write');
  const abs = resolve(dir);
  const rec = recoverFirst(abs, 'move', args);
  if (rec.report) return { report: rec.report };
  const ws = await loadWorkspace(abs);
  const m = planMove(ws.tree, buildGraph(ws.tree), { target, name: o.name, ...(o.cascade ? { cascade: true } : {}) });
  if (!m.plan) return { report: report({ command: 'move', arguments: args, findings: m.findings }) };
  const checkOpts = { engine: o.engine ?? PRIMARY_ENGINE } as const;
  const before = await runCheck(ws.tree, checkOpts);
  const plan = await buildTxnPlan(ws.tree, ws.store, [m.plan], 'planned');
  return executePlan({ ws, command: 'move', args, plan, beforeFindings: before.findings, write: !!o.write, checkOpts, recovered: rec.recovered });
}

export function register(program: Command, cli: Cli): void {
  const cmd = program.command('move <target>').description('rename a schema file, a security scheme or an operation folder')
    .requiredOption('--name <NewName>', 'new name')
    .option('--cascade', 'operation: also rename local schemas that start with the old <Op>')
    .option('--plan', 'read-only')
    .option('--write', 'apply')
    .option('--dir <dir>', 'repository directory', '.')
    .option('--report <spec>', 'report formats');
  addEngineOption(cmd).action(async (target: string, o: MoveCliOpts) => {
    await cli.run('move', o.report, async () => (await moveCommand(o.dir ?? '.', target, o, cli.args)).report);
  });
}
