/** `apicli new` (HLD §5.1, DD §6.16): scaffold an operation; gate `additive`. */
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { buildGraph } from '../../graph/graph.ts';
import { buildLinkGraph } from '../../layout/linkGraph.ts';
import { runCheck } from '../../lint/check.ts';
import { planNew, type NewOptions } from '../../scaffold/new.ts';
import { buildTxnPlan } from '../../txn/plan.ts';
import type { Report } from '../../report/envelope.ts';
import type { FixPlan } from '../../lint/registry.ts';
import { addEngineOption, loadWorkspace, report, UsageError } from '../context.ts';
import { executePlan, recoverFirst, type ExecuteOutput } from '../txnCommand.ts';
import type { Cli } from '../main.ts';
import { PRIMARY_ENGINE } from '../../lint/runner.ts';

export interface NewCliOpts { route?: string; webhook?: string; template?: string; copyFrom?: string[]; plan?: boolean; dir?: string; report?: string; engine?: 'spectral' | 'redocly' | 'none' }

export async function newCommand(dir: string, operationId: string, o: NewCliOpts, args: string[], inject?: (p: FixPlan) => FixPlan): Promise<ExecuteOutput | { report: Report }> {
  if (!!o.route === !!o.webhook) throw new UsageError('give exactly one of --route and --webhook');
  const abs = resolve(dir);
  const rec = recoverFirst(abs, 'new', args);
  if (rec.report) return { report: rec.report };
  const ws = await loadWorkspace(abs);
  const graph = buildGraph(ws.tree);
  const links = buildLinkGraph(ws.tree);
  const n: NewOptions = { operationId, ...(o.route ? { route: o.route } : {}), ...(o.webhook ? { webhook: o.webhook } : {}), ...(o.template ? { template: o.template } : {}), ...(o.copyFrom ? { copyFrom: o.copyFrom } : {}) };
  const planned = planNew(ws.tree, graph, links, n);
  if (!planned.plan) return { report: report({ command: 'new', arguments: args, findings: planned.findings }) };
  const fp = inject ? inject(planned.plan) : planned.plan;
  const checkOpts = { engine: o.engine ?? PRIMARY_ENGINE } as const;
  const before = await runCheck(ws.tree, checkOpts);
  const plan = await buildTxnPlan(ws.tree, ws.store, [fp], 'additive');
  return executePlan({ ws, command: 'new', args, plan, beforeFindings: before.findings, write: !o.plan, checkOpts, recovered: rec.recovered });
}

export function register(program: Command, cli: Cli): void {
  const cmd = program.command('new <operationId>').description('scaffold an operation folder')
    .option('--route <route>', '"<METHOD> <path>"')
    .option('--webhook <webhook>', '"<METHOD> <name>"')
    .option('--template <name>', 'template under templates/<name>/ (built-in: default)')
    .option('--copy-from <op/Schema...>', 'copy schemas (and their local closure) from other operations')
    .option('--plan', 'read-only')
    .option('--dir <dir>', 'repository directory', '.')
    .option('--report <spec>', 'report formats');
  addEngineOption(cmd).action(async (operationId: string, o: NewCliOpts) => {
    await cli.run('new', o.report, async () => (await newCommand(o.dir ?? '.', operationId, o, cli.args)).report);
  });
}
