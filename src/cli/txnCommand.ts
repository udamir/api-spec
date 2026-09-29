/**
 * Common path of every writing command (fix, patch, new, move): recovery first, then the transaction, then the
 * report with plan, applied operations, resolved and remaining findings (HLD §5.6 "Plans and outcomes").
 */
import { runCheck } from '../lint/check.ts';
import type { CheckOptions } from '../lint/types.ts';
import { recoverTransactions, type ApplyHooks } from '../txn/journal.ts';
import { runTransaction, type TxnResult } from '../txn/transaction.ts';
import type { TxnPlan } from '../txn/plan.ts';
import { loadTree, type Tree } from '../layout/tree.ts';
import { FsStore } from '../store/store.ts';
import type { ExitCondition, Finding } from '../report/types.ts';
import type { Report, ReportFilters } from '../report/envelope.ts';
import { report, type Workspace } from './context.ts';

export interface RecoveryOutcome { report?: Report; recovered: ReturnType<typeof recoverTransactions> }

/** Every writing command first recovers interrupted transactions; a rollback ends the command with exit 4. */
export function recoverFirst(dir: string, command: string, args: string[]): RecoveryOutcome {
  const recovered = recoverTransactions(dir);
  if (recovered.some((r) => r.action === 'rolled-back')) {
    return { recovered, report: report({ command, arguments: args, findings: [], conditions: ['recovered-transaction'], extra: { recovered } }) };
  }
  return { recovered };
}

export interface ExecuteInput {
  ws: Workspace;
  command: string;
  args: string[];
  plan: TxnPlan;
  beforeFindings: Finding[];
  write: boolean;
  checkOpts: CheckOptions;
  replan?: (t: Tree) => Promise<TxnPlan>;
  hooks?: ApplyHooks & { beforeStaleCheck?: () => void | Promise<void> };
  filters?: ReportFilters;
  recovered?: ReturnType<typeof recoverTransactions>;
  /** findings that stopped planning (validation of new/move) */
  extraFindings?: Finding[];
}

export interface ExecuteOutput { report: Report; txn: TxnResult }

export async function executePlan(i: ExecuteInput): Promise<ExecuteOutput> {
  const txn = await runTransaction({
    root: i.ws.dir, command: i.command, plan: i.plan, before: i.ws.tree, beforeFindings: i.beforeFindings,
    check: (t) => runCheck(t, i.checkOpts), ...(i.replan ? { replan: i.replan } : {}), write: i.write, ...(i.hooks ? { hooks: i.hooks } : {}),
  });
  const planRecords = i.plan.ops.map((op) => ({ id: op.id, action: op.action, files: op.files, resolves: op.resolves }));
  const planned = i.plan.ops.flatMap((op) => op.planned).map((p) => ({ type: p.type, detail: p }));
  const conditions: ExitCondition[] = [...txn.conditions];
  let findings: Finding[];
  let resolved: string[] | undefined;
  let remaining: string[] | undefined;
  if (txn.status === 'applied') {
    const after = await loadTree(new FsStore(i.ws.dir), { manifestPath: i.ws.tree.manifestPath });
    const chk = await runCheck(after, i.checkOpts);
    findings = chk.findings;
    const afterIds = new Set(findings.map((f) => f.id));
    resolved = i.beforeFindings.filter((f) => !afterIds.has(f.id)).map((f) => f.id).sort();
    remaining = findings.map((f) => f.id).sort();
  } else if (txn.status === 'planned') {
    findings = [...i.beforeFindings, ...(i.extraFindings ?? [])];
  } else {
    findings = [...txn.findings, ...i.beforeFindings];
  }
  const r = report({
    command: i.command, arguments: i.args, findings, conditions, filters: i.filters ?? {},
    sourceDigest: txn.digestAfter ?? i.ws.sourceDigest, manifestDigest: i.ws.manifestDigest,
    extra: {
      plan: planRecords, planned, applied: txn.applied,
      ...(resolved ? { resolved } : {}), ...(remaining ? { remaining } : {}),
      ...(i.recovered?.length ? { recovered: i.recovered } : {}),
      data: {
        transaction: { status: txn.status, ...(txn.reason ? { reason: txn.reason } : {}), ...(txn.gateSkipped ? { gateSkipped: txn.gateSkipped } : {}), ...(txn.gate ? { gate: { ok: txn.gate.ok, mode: txn.gate.mode, differences: txn.gate.differences.length } } : {}), ...(txn.retries ? { retries: txn.retries } : {}) },
        newNames: i.plan.newNames,
        ...(i.plan.newNames.length ? { breaking: 'new public model names are breaking for generated clients' } : {}),
      },
    },
  });
  return { report: r, txn };
}
