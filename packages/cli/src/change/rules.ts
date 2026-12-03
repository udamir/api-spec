/**
 * The findings of `aspec rebase`, `conflicts` and `resolve` (AD §9.7, §12.4): RB-001 an open rebase conflict (exit 7),
 * RB-002 what the replay did without a person (R2, R3, R5), RB-003 the rebase state, RB-004 a working tree the rebase
 * would overwrite, RB-005 a resolution that cannot be made. Templates hold CLI-authored words only.
 */
import { MN_RULES } from '../migrate/index.ts';
import { createRuleRegistry, defineRule, type RuleDef } from '../report/index.ts';
import { RV_RULES } from '../revision/index.ts';
import { TXN_RULES } from '../txn/index.ts';

export const RESOLVE_ACTION = 'Resolve it: aspec resolve <id> --take target|migration, --value-file <file> or --drop.';

export const CHANGE_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'RB-001',
    level: 'E',
    title: 'rebase-conflict',
    description:
      'A change of the migration cannot be replayed on the target without a decision: K1 the target changed the node to another value, K2 one side deleted what the other changed, K3 the endpoint version to create exists, K4 the combination breaks a rule each side passes alone, K5 the change became breaking for an endpoint published meanwhile.',
    fixability: 'manual',
    action: RESOLVE_ACTION,
    condition: 'conflicts',
    templates: {
      K1: 'The target changed the same node to another value.',
      K2: 'One side deleted what the other changed.',
      K3: 'The endpoint version to create already exists on the target.',
      K4: 'Together with the target the change breaks a rule that each side passes alone.',
      K5: 'The change became breaking for an endpoint the target published meanwhile.',
    },
  }),
  defineRule({
    id: 'RB-002',
    level: 'I',
    title: 'replayed',
    description:
      'What the replay did without a person: followed a rename (R2), dropped a change already made (R3), re-made a copy from its changed source (R5), or found the target already on its base.',
    fixability: 'manual',
    action: 'Review only.',
    templates: {
      R2: 'The change followed a rename or move the target made.',
      R3: 'The target already made the same change; it was dropped.',
      R5: 'The copy is made from its source as the target changed it.',
      'up-to-date': 'The migration is already based on the target tip.',
    },
  }),
  defineRule({
    id: 'RB-003',
    level: 'E',
    title: 'rebase-state',
    description: 'A rebase is in progress when a new one starts, or none is when --continue or --abort runs.',
    fixability: 'manual',
    action: 'Finish the rebase in progress (aspec rebase --continue or --abort), or start one (aspec rebase).',
    condition: 'config',
    templates: {
      'in-progress': 'A rebase is in progress.',
      'not-in-progress': 'No rebase is in progress.',
      detached: 'HEAD is not on a branch.',
      'no-target': 'There is no target: give --target, or set an upstream or origin/HEAD.',
    },
  }),
  defineRule({
    id: 'RB-004',
    level: 'E',
    title: 'dirty-tree',
    description:
      'The working tree has changes the rebase would overwrite: modified files outside the tree and the migration, or untracked files where the target has files; or the branch committed changes to files outside the tree that the target changed as well.',
    fixability: 'manual',
    action:
      'Commit or remove the changes, then run aspec rebase again. For files both sides changed: take the target version on the branch (git checkout <target> -- <file>), redo your edits, commit, then run aspec rebase again.',
    templates: {
      dirty: 'The working tree has changes the rebase would overwrite.',
      committed: 'The branch and the target both changed files outside the tree; the rebase keeps only one side.',
    },
  }),
  defineRule({
    id: 'RB-005',
    level: 'E',
    title: 'resolution',
    description: 'aspec resolve names no open conflict, or a choice this conflict does not offer.',
    fixability: 'manual',
    action: 'List the open conflicts and their choices: aspec conflicts.',
    condition: 'config',
    templates: {
      'unknown-id': 'No open conflict has this id.',
      'not-applicable': 'This conflict does not offer this choice.',
      'bad-value': 'The value file does not hold one YAML value.',
    },
  }),
];

/** RB, RV, MN and RT-005..RT-007: every rule the change module reports. */
export const CHANGE_REGISTRY = createRuleRegistry([...CHANGE_RULES, ...RV_RULES, ...MN_RULES, ...TXN_RULES]);
