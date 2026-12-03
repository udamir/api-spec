/**
 * Step 10 of the pipeline (AD §8.3, §8.6): the round-trip gate on the tree as the unwrap layer reads it, plus the
 * structural rules of the written tree (folder kinds, versions, the reference direction). The tree is loaded from the
 * staged files, assembled, and its effective model must equal the snapshot's after the typed planned changes. Every
 * remaining difference and every blocking tree finding is a planner defect: the gate refuses (RT-006, exit 4) and
 * nothing is written.
 */
import { assemble } from '../assemble/index.ts';
import {
  equalityGate,
  type DiffLocation,
  type GateDifference,
  type GateResult,
  type PlannedChange,
} from '../compare/index.ts';
import { buildGraph, directionFindings } from '../graph/index.ts';
import { loadTree, type Layout } from '../layout/index.ts';
import { createFinding, createRuleRegistry, type Finding } from '../report/index.ts';
import { MemoryStore } from '../store/index.ts';
import { TXN_RULES } from '../txn/index.ts';
import { optional, type Json, type JsonObject } from '../util/index.ts';

export interface GateInput {
  /** Tree files by repository path (text) */
  readonly files: ReadonlyMap<string, string>;
  readonly layout: Layout;
  /** The input snapshot (bundled, in its source dialect) */
  readonly before: JsonObject;
  readonly planned: readonly PlannedChange[];
}

export interface InitGateResult {
  readonly ok: boolean;
  readonly gate: GateResult;
  /**
   * Differences (RT-006) and blocking tree findings. Mutually recursive input schemas are files in `schemas/` (AD §4.5),
   * a recursive group RV-015 allows (AD §4.2), so any RV-015 here is a planner defect, as `check` would report it.
   */
  readonly findings: readonly Finding[];
}

const REFUSED = createRuleRegistry(TXN_RULES).require('RT-006');

function locationJson(location: DiffLocation | undefined): Json | undefined {
  if (location === undefined) return undefined;
  const origin = location.origin;
  return {
    pointer: location.pointer,
    ...optional('file', origin?.file),
    ...optional('filePointer', origin?.pointer),
  };
}

function differenceFinding(difference: GateDifference): Finding {
  const at = difference.after?.origin;
  return createFinding(REFUSED, {
    template: 'refused',
    vars: { mode: 'planned' },
    ...optional('file', at?.file),
    ...optional('pointer', at?.pointer),
    actual: {
      kind: difference.kind,
      key: difference.key,
      ...optional('before', locationJson(difference.before)),
      ...optional('after', locationJson(difference.after)),
      ...optional('detail', difference.detail),
    },
  });
}

/** Runs the round-trip gate and the tree rules on the staged tree files. */
export async function runInitGate(input: GateInput): Promise<InitGateResult> {
  const store = new MemoryStore(Object.fromEntries(input.files));
  const tree = await loadTree(store, { layout: input.layout });
  const all = [...tree.findings, ...directionFindings(tree, buildGraph(tree))].filter(
    (finding) => finding.level === 'E',
  );
  const assembled = assemble(tree);
  const gate = equalityGate({
    mode: 'planned',
    before: input.before,
    after: assembled.document,
    planned: input.planned,
    afterOrigins: assembled.origins,
  });
  const findings = [...gate.differences.map(differenceFinding), ...all];
  return { ok: findings.length === 0, gate, findings };
}
