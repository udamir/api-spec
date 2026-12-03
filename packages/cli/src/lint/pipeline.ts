/**
 * The check runner (AD §11.2): stages run in order; a stage whose requirements earlier findings break is `blocked`, a
 * stage that throws is `failed` (a mandatory one makes the analysis incomplete, exit 6), otherwise it reports its own
 * state. Then the manifest policy (severities, exceptions at the reference date), the rule selection and the
 * changed-file scope narrow the findings. Requirements and blocking use every finding, so selection and scope never
 * change what was checked.
 */
import { assemble, type Assembled } from '../assemble/index.ts';
import { buildGraph, type RefGraph } from '../graph/index.ts';
import type { Finding } from '../report/index.ts';
import { isAspecError, sortCodePoint } from '../util/index.ts';
import { applyPolicy } from './policy.ts';
import { inScope } from './scope.ts';
import { NO_CACHE } from './cache.ts';
import type { CheckInput, CheckResult, Stage, StageContext, StageReport } from './types.ts';

function once<T>(make: () => T): () => T {
  let value: { readonly item: T } | undefined;
  return () => (value ??= { item: make() }).item;
}

interface Run {
  readonly report: StageReport;
  readonly findings: readonly Finding[];
}

function blockedBy(stage: Stage, found: readonly Finding[]): string | undefined {
  const broken = stage.needs.flatMap((need) => {
    const blockers = need.blockers(found);
    return blockers.length === 0
      ? []
      : [`${need.id} (${sortCodePoint(new Set(blockers.map((f) => f.rule))).join(', ')})`];
  });
  return broken.length === 0 ? undefined : `blocked by ${broken.join('; ')}`;
}

function stageReport(stage: Stage, fields: Pick<StageReport, 'state' | 'reason' | 'findings'>): StageReport {
  const { id, rules, mandatory } = stage;
  return { id, rules, mandatory, ...fields };
}

async function runStage(stage: Stage, ctx: StageContext): Promise<Run> {
  const reason = blockedBy(stage, ctx.earlier);
  if (reason !== undefined)
    return { report: stageReport(stage, { state: 'blocked', reason, findings: 0 }), findings: [] };
  try {
    const outcome = await stage.run(ctx);
    const state = outcome.state ?? 'completed';
    const fields = {
      state,
      findings: outcome.findings.length,
      ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
    };
    return { report: stageReport(stage, fields), findings: outcome.findings };
  } catch (error) {
    // an AspecError (a missing base, a refused path) keeps its finding and exit condition: swallowed into a failed
    // stage of a non-mandatory stage, it would turn into a pass
    if (isAspecError(error)) throw error;
    const fields = { state: 'failed' as const, reason: 'the stage failed internally', findings: 0 };
    return { report: stageReport(stage, fields), findings: [] };
  }
}

function addUnique(target: Finding[], seen: Set<string>, findings: readonly Finding[]): void {
  for (const finding of findings) {
    if (seen.has(finding.id)) continue;
    seen.add(finding.id);
    target.push(finding);
  }
}

function isReported(stage: StageReport, selected: ReadonlySet<string> | undefined): boolean {
  return selected === undefined || stage.rules.length === 0 || stage.rules.some((rule) => selected.has(rule));
}

/** Runs the stages on a tree and returns the findings, the stage coverage and what the policy and scope dropped. */
export async function runCheck(input: CheckInput): Promise<CheckResult> {
  const { tree, manifest, store, referenceDate } = input;
  const graph = once<RefGraph>(() => buildGraph(tree));
  const assembled = once<Assembled>(() => assemble(tree));
  const found: Finding[] = [];
  const seen = new Set<string>();
  const stages: StageReport[] = [];
  for (const stage of input.stages) {
    const cache = input.cache ?? NO_CACHE;
    const ctx: StageContext = { tree, manifest, store, referenceDate, graph, assembled, cache, earlier: [...found] };
    const run = await runStage(stage, ctx);
    stages.push(run.report);
    addUnique(found, seen, run.findings);
  }
  const policy = applyPolicy(found, { manifest, referenceDate, rules: input.rules });
  const selected = policy.findings.filter((finding) => input.selected?.has(finding.rule) ?? true);
  const scoped =
    input.changed === undefined ? selected : inScope(selected, { tree, graph: graph(), changed: input.changed });
  return {
    findings: scoped,
    stages: stages.filter((stage) => isReported(stage, input.selected)),
    policyFindings: policy.problems,
    suppressed: policy.suppressed,
    outOfScope: selected.length - scoped.length,
  };
}
