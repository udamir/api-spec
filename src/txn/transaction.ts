/**
 * Transaction lifecycle (DD §6.12.1, M-40, M-42):
 * plan → preconditions (mode) → stage → reassemble → re-check → gate(mode) → independent checks → idempotence
 * → stale-input check → journal → apply → verify → commit journal.
 */
import { canonicalJson, codePointCompare, isPlainObject, sha256 } from '../util/canon.ts';
import { FsStore, sourceDigest, type FileStore, type RepoPath } from '../store/store.ts';
import { loadTree, type Tree } from '../layout/tree.ts';
import { fingerprint, contextId, makeFinding, type ExitCondition, type Finding } from '../report/types.ts';
import { buildLintDocument } from '../lint/lintDoc.ts';
import type { CheckResult } from '../lint/types.ts';
import type { GateResult, PlannedChange } from '../compare/types.ts';
import { OverlayStore } from './overlay.ts';
import type { TxnPlan } from './plan.ts';
import { loadGate, refusedTypes } from './gate.ts';
import { applyJournaled, ApplyError, type ApplyHooks } from './journal.ts';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export interface TxnOptions {
  /** absolute repository directory (the FsStore root) */
  root: string;
  command: string;
  plan: TxnPlan;
  before: Tree;
  beforeFindings: Finding[];
  check: (tree: Tree) => Promise<CheckResult>;
  /** idempotence: planners run again on the staged tree; must return an empty plan */
  replan?: (tree: Tree) => Promise<TxnPlan>;
  write: boolean;
  manifestPath?: RepoPath;
  hooks?: ApplyHooks & { beforeStaleCheck?: () => void | Promise<void>; store?: FileStore };
}

export interface TxnResult {
  status: 'planned' | 'applied' | 'aborted' | 'refused';
  conditions: ExitCondition[];
  /** findings that explain an abort (NM-008 gate, new blocking findings, NM-009, stale input) */
  findings: Finding[];
  reason?: string;
  gate?: GateResult;
  gateSkipped?: string;
  after?: { tree: Tree; check: CheckResult };
  applied: string[];
  digestBefore?: string;
  digestAfter?: string;
  retries?: number;
  txnId?: string;
}

function relocationMap(planned: PlannedChange[]): Map<RepoPath, RepoPath> {
  const m = new Map<RepoPath, RepoPath>();
  for (const p of planned) if (p.type === 'relocation' && p.from.pointer === '' && p.to.pointer === '') m.set(p.from.file, p.to.file);
  return m;
}

/**
 * Planned changes handed to the model gate. Relocations of whole files, orderings and copy link lines are
 * representational (the effective model does not see them), so they are checked by the mode table above and not
 * passed on where the compare gate would count them as unplanned (its `preserve` accepts no types at all).
 */
const GATE_ACCEPTS: Record<string, Set<string>> = {
  preserve: new Set(),
  planned: new Set(['relocation', 'copy', 'rename', 'promotion', 'extraction', 'generated-operation-id', 'upgrade', 'removal', 'placement-migration', 'ordering']),
  additive: new Set(['new-operation', 'relocation', 'ordering']),
};
function gatePlanned(mode: string, planned: PlannedChange[]): PlannedChange[] {
  const acc = GATE_ACCEPTS[mode];
  return acc ? planned.filter((p) => acc.has(p.type)) : planned;
}

function exampleValues(doc: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key?: string) => {
    if (Array.isArray(v)) { if (key === 'examples') for (const x of v) out.push(canonicalJson(x)); v.forEach((x) => walk(x)); return; }
    if (!isPlainObject(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if ((k === 'example' || k === 'value') && key !== 'properties') out.push(`${k}:${canonicalJson(x)}`);
      walk(x, k);
    }
  };
  walk(doc);
  return out.sort(codePointCompare);
}

function abortFinding(rule: string, template: string, text: string, extra: Partial<Parameters<typeof makeFinding>[0]> = {}): Finding {
  return makeFinding({ rule, level: 'E', template, text, action: 'Nothing was written; see the rule documentation.', ...extra });
}

export async function runTransaction(o: TxnOptions): Promise<TxnResult> {
  const plan = o.plan;
  const planned = plan.ops.flatMap((op) => op.planned);
  const res: TxnResult = { status: 'planned', conditions: [], findings: [], applied: [] };
  // 1–2 preconditions: planned-change types allowed by the mode, before staging
  const refused = refusedTypes(plan.gate, planned);
  if (refused.length) {
    return { ...res, status: 'refused', conditions: ['internal'], reason: `plan contains planned-change types that gate mode ${plan.gate} does not allow: ${refused.join(', ')}`,
      findings: [abortFinding('NM-008', 'mode-refused', `The plan contains change types that gate mode ${plan.gate} does not allow.`, { actual: refused })] };
  }
  const base = o.hooks?.store ?? new FsStore(o.root);
  const manifestPath = o.manifestPath ?? o.before.manifestPath;
  res.digestBefore = await sourceDigest(base, o.before.root, manifestPath);
  // 3 stage
  const overlay = new OverlayStore(base, plan.writes);
  const after = await loadTree(overlay, { manifestPath });
  // 4 reassemble and re-check
  const afterCheck = await o.check(after);
  res.after = { tree: after, check: afterCheck };
  const reloc = relocationMap(planned);
  const beforeIds = new Set<string>();
  for (const f of o.beforeFindings) {
    beforeIds.add(f.id);
    const file = f.location.file;
    if (file && reloc.has(file)) beforeIds.add(fingerprint(f.rule, reloc.get(file)!, f.identityPath ?? '', contextId(f.context)));
  }
  const newBlocking = afterCheck.findings.filter((f) => f.level === 'E' && !beforeIds.has(f.id));
  if (newBlocking.length) return { ...res, status: 'aborted', conditions: ['internal'], reason: 'the staged result has new blocking findings', findings: newBlocking };
  // 5 gate
  if (plan.gate !== 'none') {
    const runGate = await loadGate();
    if (!runGate) res.gateSkipped = 'compare module (src/compare/gates.ts) not available';
    else {
      const b = buildLintDocument(o.before);
      const a = buildLintDocument(after);
      const g = await runGate({ mode: plan.gate, before: b.doc, after: a.doc, planned: gatePlanned(plan.gate, planned), beforeOrigins: b.assembled.origins, afterOrigins: a.assembled.origins });
      res.gate = g;
      if (!g.ok) {
        const d = g.differences[0]!;
        return { ...res, status: 'aborted', conditions: ['internal'], reason: `gate ${plan.gate} failed`,
          findings: [abortFinding('NM-008', 'preservation', `The ${plan.gate} gate found a change outside the allowed set.`, {
            ...(d.after?.file ? { file: d.after.file, pointer: d.after.filePointer ?? '' } : {}),
            actual: { kind: d.kind, key: d.key, beforePointer: d.before?.pointer, afterPointer: d.after?.pointer, differences: g.differences.length },
          })] };
      }
    }
    // 6 independent checks: example values are preserved byte for byte (canonical JSON), except for new operations
    if (plan.gate === 'preserve' || plan.gate === 'planned') {
      const eb = exampleValues(buildLintDocument(o.before).doc);
      const ea = exampleValues(buildLintDocument(after).doc);
      if (canonicalJson(eb) !== canonicalJson(ea)) {
        return { ...res, status: 'aborted', conditions: ['internal'], reason: 'example values changed', findings: [abortFinding('NM-007', 'example-values', 'An example or default payload changed during the transaction.')] };
      }
    }
  }
  // 7 idempotence
  if (o.replan) {
    const again = await o.replan(after);
    if (again.ops.length) {
      return { ...res, status: 'aborted', conditions: ['internal'], reason: 'a second planning run produced new edits',
        findings: [abortFinding('NM-009', 'idempotence', 'Planning again on the staged result produced new edits.', { actual: again.ops.map((x) => x.id) })] };
    }
  }
  if (!o.write) return res;
  // 8 stale-input check
  await o.hooks?.beforeStaleCheck?.();
  const stale: string[] = [];
  for (const [p, sha] of plan.inputs) {
    const abs = join(o.root, p);
    const cur = existsSync(abs) ? sha256(readFileSync(abs)) : null;
    if (cur !== sha) stale.push(p);
  }
  if (stale.length) {
    return { ...res, status: 'aborted', conditions: ['config'], reason: 'an input changed since planning; re-run the command',
      findings: [abortFinding('NM-008', 'stale-input', 'An input file changed between planning and apply; nothing was written. Re-run the command.', { file: stale[0]!, actual: stale })] };
  }
  // 9 journal and apply
  const txnId = sha256(canonicalJson([o.command, [...plan.writes].sort((x, y) => codePointCompare(x[0], y[0]))])).slice(0, 16);
  try {
    const r = applyJournaled(o.root, txnId, o.command, plan.gate, plan.writes, o.hooks);
    res.retries = r.retries;
  } catch (e) {
    if (e instanceof ApplyError) return { ...res, status: 'aborted', conditions: ['internal'], reason: e.message, txnId };
    throw e;
  }
  res.txnId = txnId;
  res.status = 'applied';
  res.applied = plan.ops.map((x) => x.id);
  // verify
  res.digestAfter = await sourceDigest(new FsStore(o.root), o.before.root, manifestPath);
  return res;
}
