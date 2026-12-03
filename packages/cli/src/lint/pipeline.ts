/**
 * The check runner (AD §11.2): stages run in order; a stage whose requirements earlier findings break is `blocked`, a
 * stage that throws is `failed` (a mandatory one makes the analysis incomplete, exit 6), otherwise it reports its own
 * state. Then the manifest policy (severities, exceptions at the reference date), the rule selection and the
 * changed-file scope narrow the findings. Requirements and blocking use every finding, so selection and scope never
 * change what was checked; the findings that block a mandatory stage stay in the report whatever the scope, so a
 * scoped check never passes with a mandatory stage blocked by a finding it hides.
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
  /** The findings that blocked the stage */
  readonly blockers: readonly Finding[];
}

interface Blocked {
  readonly reason: string;
  readonly blockers: readonly Finding[];
}

function blockedBy(stage: Stage, found: readonly Finding[]): Blocked | undefined {
  const broken = stage.needs.flatMap((need) => {
    const blockers = need.blockers(found);
    return blockers.length === 0
      ? []
      : [{ blockers, text: `${need.id} (${sortCodePoint(new Set(blockers.map((f) => f.rule))).join(', ')})` }];
  });
  if (broken.length === 0) return undefined;
  return {
    reason: `blocked by ${broken.map((item) => item.text).join('; ')}`,
    blockers: broken.flatMap((item) => item.blockers),
  };
}

function stageReport(stage: Stage, fields: Pick<StageReport, 'state' | 'reason' | 'findings'>): StageReport {
  const { id, rules, mandatory } = stage;
  return { id, rules, mandatory, ...fields };
}

async function runStage(stage: Stage, ctx: StageContext): Promise<Run> {
  const blocked = blockedBy(stage, ctx.earlier);
  if (blocked !== undefined) {
    const report = stageReport(stage, { state: 'blocked', reason: blocked.reason, findings: 0 });
    return { report, findings: [], blockers: blocked.blockers };
  }
  try {
    const outcome = await stage.run(ctx);
    const state = outcome.state ?? 'completed';
    const fields = {
      state,
      findings: outcome.findings.length,
      ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
    };
    return { report: stageReport(stage, fields), findings: outcome.findings, blockers: [] };
  } catch (error) {
    // an AspecError (a missing base, a refused path) keeps its finding and exit condition: swallowed into a failed
    // stage of a non-mandatory stage, it would turn into a pass
    if (isAspecError(error)) throw error;
    const fields = { state: 'failed' as const, reason: 'the stage failed internally', findings: 0 };
    return { report: stageReport(stage, fields), findings: [], blockers: [] };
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

interface ScopeOf {
  readonly tree: CheckInput['tree'];
  readonly graph: () => RefGraph;
  /** Ids of the findings that block a mandatory stage */
  readonly blockers: ReadonlySet<string>;
  readonly changed: ReadonlySet<string>;
}

/** The changed-file scope, keeping the findings that block a mandatory stage. */
function scopedFindings(findings: readonly Finding[], scope: ScopeOf): readonly Finding[] {
  const kept = new Set(inScope(findings, { tree: scope.tree, graph: scope.graph(), changed: scope.changed }));
  return findings.filter((finding) => kept.has(finding) || scope.blockers.has(finding.id));
}

/** Runs the stages on a tree and returns the findings, the stage coverage and what the policy and scope dropped. */
export async function runCheck(input: CheckInput): Promise<CheckResult> {
  const { tree, manifest, store, referenceDate } = input;
  const graph = once<RefGraph>(() => buildGraph(tree));
  const assembled = once<Assembled>(() => assemble(tree));
  const found: Finding[] = [];
  const seen = new Set<string>();
  const stages: StageReport[] = [];
  const blockers = new Set<string>();
  for (const stage of input.stages) {
    const cache = input.cache ?? NO_CACHE;
    const ctx: StageContext = { tree, manifest, store, referenceDate, graph, assembled, cache, earlier: [...found] };
    const run = await runStage(stage, ctx);
    stages.push(run.report);
    addUnique(found, seen, run.findings);
    if (stage.mandatory) for (const finding of run.blockers) blockers.add(finding.id);
  }
  const policy = applyPolicy(found, { manifest, referenceDate, rules: input.rules });
  const selected = policy.findings.filter((finding) => input.selected?.has(finding.rule) ?? true);
  const scoped =
    input.changed === undefined
      ? selected
      : scopedFindings(selected, { tree, graph, blockers, changed: input.changed });
  return {
    findings: scoped,
    stages: stages.filter((stage) => isReported(stage, input.selected)),
    policyFindings: policy.problems,
    suppressed: policy.suppressed,
    outOfScope: selected.length - scoped.length,
  };
}
