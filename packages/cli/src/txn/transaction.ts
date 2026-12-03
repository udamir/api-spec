/**
 * The transaction every writing command runs (AD §11.4): recover interrupted transactions, stage in an overlay, gate the
 * staged result (mode as a typed parameter), check idempotence (planning again changes nothing), check that no input
 * changed since it was read (content hashes), then write through the journal with rollback. Plan mode stops before writing and reports the planned operations.
 */
import { createFinding, createRuleRegistry, type Finding } from '../report/index.ts';
import { FsStore, type FileStore } from '../store/index.ts';
import { canonicalJson, sha256, type Sha256 } from '../util/index.ts';
import type { GateHook, GateInput, GateMode } from './gate.ts';
import { assertAllInside } from './inside.ts';
import {
  ATOMIC_WRITE_THRESHOLD,
  commitJournaled,
  recoverTransactions,
  type PendingTransaction,
  type Recovered,
} from './journal.ts';
import { OverlayStore, type PlannedFile } from './overlay.ts';
import { TXN_RULES } from './rules.ts';

const RULES = createRuleRegistry(TXN_RULES);

export interface TransactionInput {
  /** Absolute repository root */
  readonly root: string;
  readonly command: string;
  readonly mode: GateMode;
  /** Stages the command's writes and deletes in the overlay */
  readonly stage: (overlay: OverlayStore) => Promise<void>;
  /** The gate of the mode; without one, the staged result is not checked (only for tests and trivial writers) */
  readonly gate?: GateHook;
  /**
   * Idempotence check (AD §11.4): plans again on the staged result and returns the number of further edits it would
   * make; anything but zero refuses the write
   */
  readonly replan?: (after: FileStore) => Promise<number>;
  /** Content hash of every input when it was read (`null`: it did not exist) */
  readonly inputs?: ReadonlyMap<string, Sha256 | null>;
  /** `false`: plan only, write nothing */
  readonly write: boolean;
  /** The store the transaction reads (default: the file system at `root`) */
  readonly base?: FileStore;
  /**
   * AD §8.3 step 11: a commit of more than `ATOMIC_WRITE_THRESHOLD` files uses per-file atomic writes (`atomic`
   * durability) instead of an fsync per file; for `init` of a large tree
   */
  readonly atomicLargeTrees?: boolean;
}

export interface TransactionResult {
  /** `unchanged`: nothing to write; `planned`: plan mode; `committed`: written; `refused`: nothing written */
  readonly status: 'unchanged' | 'planned' | 'committed' | 'refused';
  readonly plan: readonly PlannedFile[];
  /** Recovery findings (RT-007), gate findings with RT-006, or RT-005 */
  readonly findings: readonly Finding[];
  readonly recovered: readonly Recovered[];
  /** The transaction id (journal folder) */
  readonly id: string;
}

async function staleInputs(base: FileStore, inputs: ReadonlyMap<string, Sha256 | null>): Promise<readonly string[]> {
  const stale: string[] = [];
  for (const [path, expected] of inputs) {
    const bytes = await base.read(path);
    if ((bytes === undefined ? null : sha256(bytes)) !== expected) stale.push(path);
  }
  return stale;
}

/** RT-007 for each recovered transaction. */
export function recoveryFindings(recovered: readonly Recovered[]): Finding[] {
  return recovered.map((item) =>
    createFinding(RULES.require('RT-007'), {
      template: 'recovered',
      actual: { id: item.id, command: item.command, action: item.action, files: [...item.files] },
    }),
  );
}

/** RT-008 for each transaction interrupted while writing, with the command that recovers it. */
export function pendingFindings(pending: readonly PendingTransaction[]): Finding[] {
  return pending.map((item) =>
    createFinding(RULES.require('RT-008'), {
      template: 'pending',
      actual: { id: item.id, command: item.command, files: [...item.files] },
      command: `aspec ${RECOVERING_COMMANDS.has(item.command) ? item.command : 'migration apply'}`,
    }),
  );
}

/** Journal commands that recover when run again without arguments. */
const RECOVERING_COMMANDS: ReadonlySet<string> = new Set([
  'migration apply',
  'migration capture',
  'migration tidy',
  'prepare',
  'rebase',
  'resolve',
]);

/** Gate and stale-input findings that refuse the write (empty when it may proceed). */
async function refusalOf(
  input: TransactionInput,
  staged: { readonly base: FileStore; readonly overlay: OverlayStore; readonly changes: GateInput['changes'] },
): Promise<readonly Finding[]> {
  const { base, overlay, changes } = staged;
  const outcome =
    input.gate === undefined
      ? { ok: true as const }
      : await input.gate({ mode: input.mode, before: base, after: overlay, changes });
  if (!outcome.ok)
    return [
      createFinding(RULES.require('RT-006'), { template: 'refused', vars: { mode: input.mode } }),
      ...outcome.findings,
    ];
  const further = input.replan === undefined ? 0 : await input.replan(overlay);
  if (further > 0) return [createFinding(RULES.require('RT-006'), { template: 'not-idempotent', actual: further })];
  const stale = await staleInputs(base, input.inputs ?? new Map());
  return stale.length === 0
    ? []
    : [createFinding(RULES.require('RT-005'), { template: 'stale-input', actual: [...stale] })];
}

/** Runs a transaction. */
export async function runTransaction(input: TransactionInput): Promise<TransactionResult> {
  const recovered = await recoverTransactions(input.root);
  const base = input.base ?? new FsStore(input.root);
  const overlay = new OverlayStore(base);
  await input.stage(overlay);
  const changes = await overlay.changes();
  const plan = await overlay.plan();
  const id = sha256(canonicalJson([input.command, plan.map((item) => [item.path, item.after])])).slice(0, 16);
  const result = { plan, recovered, id, findings: recoveryFindings(recovered) };
  if (changes.length === 0) return { ...result, status: 'unchanged' };
  const refusal = await refusalOf(input, { base, overlay, changes });
  if (refusal.length > 0) return { ...result, status: 'refused', findings: [...result.findings, ...refusal] };
  if (!input.write) return { ...result, status: 'planned' };
  await assertAllInside(input.root, changes);
  const durability =
    input.atomicLargeTrees === true && changes.length > ATOMIC_WRITE_THRESHOLD ? 'atomic' : 'journaled';
  await commitJournaled({ root: input.root, id, command: input.command, changes, durability });
  return { ...result, status: 'committed' };
}
