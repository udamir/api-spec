/** `apicli fix` (HLD §5.1, §5.4): `--plan` is read-only; `--write` runs the fix transaction. */
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { planFixes } from '../../lint/fix.ts';
import { buildTxnPlan, compatiblePlans, type TxnPlan } from '../../txn/plan.ts';
import { resolveAsOf } from '../../vcs/date.ts';
import type { Report } from '../../report/envelope.ts';
import type { Tree } from '../../layout/tree.ts';
import type { ApplyHooks } from '../../txn/journal.ts';
import { addEngineOption, addReportOptions, filtersOf, loadWorkspace, UsageError, type CommonOpts } from '../context.ts';
import { executePlan, recoverFirst, type ExecuteOutput } from '../txnCommand.ts';
import { ruleInfo } from './check.ts';
import type { Cli } from '../main.ts';
import { PRIMARY_ENGINE } from '../../lint/runner.ts';
import { sp003Fix } from './_sp003.ts';

export interface FixOpts extends CommonOpts { plan?: boolean; write?: boolean; only?: string; engine?: 'spectral' | 'redocly' | 'none'; asOf?: string }

export async function fixCommand(dir: string, o: FixOpts, args: string[], hooks?: ApplyHooks & { beforeStaleCheck?: () => void | Promise<void> }): Promise<ExecuteOutput | { report: Report }> {
  if (!!o.plan === !!o.write) throw new UsageError('give exactly one of --plan and --write');
  // SP-003 placement migrations (integration): Track C's planner has no SP-003 fixer
  if (o.only?.split(',').includes('SP-003')) return { report: await sp003Fix(dir, o, args) };
  const abs = resolve(dir);
  const rec = recoverFirst(abs, 'fix', args);
  if (rec.report) return { report: rec.report };
  const asOf = await resolveAsOf({ cwd: abs, ...(o.asOf ? { asOf: o.asOf } : {}) });
  const ws = await loadWorkspace(abs);
  const only = o.only ? o.only.split(',') : undefined;
  const checkOpts = { engine: o.engine ?? PRIMARY_ENGINE, asOf: asOf.date } as const;
  const planning = await planFixes(ws.tree, { ...(only ? { only } : {}) }, checkOpts);
  const accepted = compatiblePlans(planning.plans).accepted;
  const plan = await buildTxnPlan(ws.tree, ws.store, accepted, accepted.length ? planning.gate : 'none');
  const replan = async (t: Tree): Promise<TxnPlan> => {
    const again = await planFixes(t, { ...(only ? { only } : {}), safeOnly: true }, checkOpts);
    return buildTxnPlan(t, t.store, compatiblePlans(again.plans).accepted, 'none');
  };
  return executePlan({
    ws, command: 'fix', args, plan, beforeFindings: planning.run.result.findings, write: !!o.write && plan.writes.size > 0,
    checkOpts, replan, ...(hooks ? { hooks } : {}), filters: filtersOf(o), recovered: rec.recovered,
  });
}

export function register(program: Command, cli: Cli): void {
  const cmd = program.command('fix [dir]').description('plan or apply safe and conditional fixes')
    .option('--plan', 'print the ordered operations (read-only)')
    .option('--write', 'apply through the fix transaction')
    .option('--only <sel>', 'rule selectors; required for opt-in fixes')
    .option('--as-of <date>', 'reference date for expiries');
  addEngineOption(addReportOptions(cmd)).action(async (dir: string | undefined, o: FixOpts) => {
    await cli.run('fix', o.report, async () => (await fixCommand(dir ?? '.', o, cli.args)).report, { rules: ruleInfo() });
  });
}
