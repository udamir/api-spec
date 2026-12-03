/**
 * Stages of AD §11.2 whose engines are not in this package yet. Each reports its coverage as `unsupported` with the
 * reason, so a report never claims a check that did not run; the module that brings the engine replaces the stage
 * (same id) in the stage list.
 */
import type { Stage } from '../types.ts';

function pending(id: string, rules: readonly string[], reason: string): Stage {
  return { id, rules, needs: [], mandatory: false, run: () => ({ findings: [], state: 'unsupported', reason }) };
}

/** Step 1: migration files against their schema and tag rules (the `migrate` format layer plugs this slot). */
export const MIGRATION_FILES_STAGE = pending(
  'migration-files',
  ['RV-004', 'RV-005', 'RV-013'],
  'migration files are checked by the migration format stage',
);

/** Step 2: the tree equals the base tree with the branch's migration applied (RV-016). */
export const RECORDED_CHANGES_STAGE = pending(
  'recorded-changes',
  ['RV-016'],
  'recorded-change verification needs the migration apply engine',
);

/** Step 6: the allOf and projection merge of the render bundle, in memory (BD rules). */
export const COMPOSITION_STAGE = pending('composition', [], 'composition analysis needs the compose adapter');

/** Step 7: rules against the migration, history entries, the inventory and the target. */
export const MIGRATION_RULES_STAGE = pending(
  'migration-rules',
  ['RV-002', 'RV-003', 'RV-005', 'RV-006', 'RV-009', 'RV-011', 'RV-012', 'RV-013', 'RV-018', 'RV-019', 'RV-020'],
  'migration rules need the migration apply engine',
);

/** `--verify-history`: the tree equals every inventory migration replayed from the init commit (RV-017). */
export const HISTORY_STAGE = pending('history', ['RV-017'], 'history verification needs the migration apply engine');
