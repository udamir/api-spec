/** `apicli patch` (HLD §5.1, DD §6.12.6, M-41): apply a report patch to the comment-preserving AST, no gate. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import { runCheck } from '../../lint/check.ts';
import { buildTxnPlan, type TxnPlan } from '../../txn/plan.ts';
import { PatchError } from '../../txn/astPatch.ts';
import { planFixes } from '../../lint/fix.ts';
import { compatiblePlans } from '../../txn/plan.ts';
import type { JsonPatchOp } from '../../report/types.ts';
import type { Report } from '../../report/envelope.ts';
import type { Tree } from '../../layout/tree.ts';
import type { ApplyHooks } from '../../txn/journal.ts';
import { addEngineOption, loadWorkspace, log, report, UsageError } from '../context.ts';
import { executePlan, recoverFirst, type ExecuteOutput } from '../txnCommand.ts';
import type { Cli } from '../main.ts';
import { PRIMARY_ENGINE } from '../../lint/runner.ts';

export interface PatchOpts { plan?: boolean; write?: boolean; fromReport?: string; finding?: string; choice?: string; report?: string; engine?: 'spectral' | 'redocly' | 'none'; dir?: string }

export interface PatchSpec { file: string; ops: JsonPatchOp[]; fileSha256?: string; producedBy?: string }

/** Resolve the patch to apply from a patch file or a saved report (`--from-report --finding [--choice]`). */
export function loadPatchSpec(file: string | undefined, patchFile: string | undefined, o: PatchOpts): PatchSpec {
  if (o.fromReport) {
    const rep = JSON.parse(readFileSync(o.fromReport, 'utf8')) as Report;
    const f = rep.findings.find((x) => x.id === o.finding);
    if (!f) throw new UsageError(`finding ${o.finding ?? '(none)'} is not in the report`);
    const choice = o.choice !== undefined ? f.remediation.choices?.[Number(o.choice)] : undefined;
    const ops = choice ? choice.patch : f.remediation.patch;
    if (!ops) throw new UsageError('the finding has no patch');
    const target = f.remediation.file ?? f.location.file;
    if (!target) throw new UsageError('the finding has no file');
    if (file && file !== target) throw new UsageError(`the patch applies to ${target}, not ${file}`);
    return { file: target, ops, ...(f.remediation.fileSha256 ? { fileSha256: f.remediation.fileSha256 } : {}), producedBy: rep.arguments[0] === rep.command.split(' ')[0] ? `apicli ${rep.arguments.join(' ')}` : `apicli ${rep.command} ${rep.arguments.join(' ')}`.trim() };
  }
  if (!file || !patchFile) throw new UsageError('give <file> <patch.json>, or --from-report with --finding');
  const raw = JSON.parse(readFileSync(patchFile, 'utf8')) as JsonPatchOp[] | { patch: JsonPatchOp[]; fileSha256?: string };
  return Array.isArray(raw) ? { file, ops: raw } : { file, ops: raw.patch, ...(raw.fileSha256 ? { fileSha256: raw.fileSha256 } : {}) };
}

export async function patchCommand(dir: string, spec: PatchSpec, o: PatchOpts, args: string[], hooks?: ApplyHooks & { beforeStaleCheck?: () => void | Promise<void> }): Promise<ExecuteOutput | { report: Report }> {
  if (!!o.plan === !!o.write) throw new UsageError('give exactly one of --plan and --write');
  const abs = resolve(dir);
  const rec = recoverFirst(abs, 'patch', args);
  if (rec.report) return { report: rec.report };
  const ws = await loadWorkspace(abs);
  const target = ws.tree.file(spec.file);
  if (!target) throw new UsageError(`no such tree file: ${spec.file}`);
  if (spec.fileSha256 && spec.fileSha256 !== target.sha256) {
    log(`${spec.file} changed since the report was produced; re-run ${spec.producedBy ?? 'the command that produced the patch'}`);
    return { report: report({ command: 'patch', arguments: args, findings: [], conditions: ['config'], extra: { data: { refused: 'file-changed', rerun: spec.producedBy ?? null } } }) };
  }
  const checkOpts = { engine: o.engine ?? PRIMARY_ENGINE } as const;
  const before = await runCheck(ws.tree, checkOpts);
  let plan: TxnPlan;
  try {
    plan = await buildTxnPlan(ws.tree, ws.store, [{ resolves: [], action: 'update', planned: [], edits: [{ kind: 'patch', file: spec.file, ops: spec.ops }] }], 'none');
  } catch (e) {
    if (e instanceof PatchError) {
      log(`patch aborted: ${e.message}`);
      return { report: report({ command: 'patch', arguments: args, findings: before.findings, conditions: ['config'], extra: { data: { aborted: e.code } } }) };
    }
    throw e;
  }
  // idempotence of normalization on the patched file (no other planners: a patch changes the API on purpose)
  const replan = async (t: Tree): Promise<TxnPlan> => {
    const again = await planFixes(t, { only: ['NM-002'], safeOnly: true }, checkOpts);
    return buildTxnPlan(t, t.store, compatiblePlans(again.plans.filter((p) => p.edits.every((e) => e.file === spec.file))).accepted, 'none');
  };
  return executePlan({ ws, command: 'patch', args, plan, beforeFindings: before.findings, write: !!o.write, checkOpts, replan, ...(hooks ? { hooks } : {}), recovered: rec.recovered });
}

export function register(program: Command, cli: Cli): void {
  const cmd = program.command('patch [file] [patchFile]').description('apply a JSON Patch from a report through the transaction (no gate)')
    .option('--from-report <report>', 'take the patch from a saved JSON report')
    .option('--finding <id>', 'finding fingerprint in the report')
    .option('--choice <n>', 'choice index of a manual finding')
    .option('--plan', 'read-only')
    .option('--write', 'apply')
    .option('--dir <dir>', 'repository directory', '.')
    .option('--report <spec>', 'report formats');
  addEngineOption(cmd).action(async (file: string | undefined, patchFile: string | undefined, o: PatchOpts) => {
    await cli.run('patch', o.report, async () => {
      const spec = loadPatchSpec(file, patchFile, o);
      return (await patchCommand(o.dir ?? '.', spec, o, cli.args)).report;
    });
  });
}
