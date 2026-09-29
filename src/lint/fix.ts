/**
 * Fix planning (HLD §5.4): collect the fix plans of every rule with a planner for the selected findings.
 * Safe fixes always run; conditional fixes run unless opt-in; opt-in fixes run only when named with `--only`.
 */
import type { Tree } from '../layout/tree.ts';
import type { GateMode } from '../compare/types.ts';
import type { Finding } from '../report/types.ts';
import type { CheckOptions } from './types.ts';
import type { FixPlan, RuleContext } from './registry.ts';
import { runCheckDetailed, registryWith } from './check.ts';
import type { RunOutput } from './runner.ts';

export interface FixSelection {
  /** rule selectors (`--only`) */
  only?: string[];
  /** only safe fixes (idempotence re-planning) */
  safeOnly?: boolean;
}

export interface FixPlanning {
  plans: FixPlan[];
  gate: GateMode;
  run: RunOutput;
  /** findings with a planner that were not planned (conditional precondition failed, opt-in not selected) */
  unplanned: Finding[];
}

const GATE_RANK: Record<string, number> = { preserve: 0, planned: 1, additive: 2 };

export async function planFixes(tree: Tree, sel: FixSelection = {}, opts: CheckOptions = {}): Promise<FixPlanning> {
  const run = await runCheckDetailed(tree, opts);
  return planFromRun(run, sel, opts);
}

export function planFromRun(run: RunOutput, sel: FixSelection = {}, opts: CheckOptions = {}): FixPlanning {
  const reg = registryWith((opts.extraRules ?? []) as never[]);
  const only = sel.only?.length ? reg.select(sel.only) : undefined;
  const plans: FixPlan[] = [];
  const unplanned: Finding[] = [];
  let gate: GateMode = 'preserve';
  const ctx: RuleContext = run.ctx;
  for (const rule of reg.all()) {
    if (!rule.fix) continue;
    if (only && !only.has(rule.id)) continue;
    if (rule.fix.optIn && !only) continue;
    if (sel.safeOnly && rule.fix.fixability !== 'safe') continue;
    const findings = run.result.findings.filter((f) => f.rule === rule.id && f.remediation.fixability !== 'manual');
    if (!findings.length) continue;
    const got = rule.fix.plan(ctx, findings);
    const covered = new Set(got.flatMap((p) => p.resolves));
    unplanned.push(...findings.filter((f) => !covered.has(f.id)));
    if (got.length && GATE_RANK[rule.fix.gate]! > GATE_RANK[gate]!) gate = rule.fix.gate;
    plans.push(...got);
  }
  return { plans, gate, run, unplanned };
}
