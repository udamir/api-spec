/**
 * The findings the `migration` command adds (MCD §11): MN-001..MN-012. Templates hold CLI-authored words only; files,
 * paths and values go in typed fields. The RV family stays in `revision`.
 */
import { createRuleRegistry, defineRule, type RuleDef } from '../report/index.ts';
import { RV_RULES } from '../revision/index.ts';
import { TXN_RULES } from '../txn/index.ts';

const NEW = 'aspec migration new <tag> "<title>"';

export const MN_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'MN-001',
    level: 'E',
    title: 'missing-tag',
    description: '`migration new` was run without a tag or a title argument.',
    fixability: 'manual',
    action: `Give the tag and the title: ${NEW}.`,
    condition: 'config',
    templates: { 'missing-tag': 'migration new needs a tag and a title.' },
  }),
  defineRule({
    id: 'MN-002',
    level: 'E',
    title: 'no-open-migration',
    description: 'The branch has no open migration: no migration file outside the inventory at its base.',
    fixability: 'manual',
    action: `Start one: ${NEW}.`,
    condition: 'missing',
    templates: {
      'no-migration': 'There is no open migration.',
      'migration-missing': 'The migration file does not exist or does not parse.',
    },
  }),
  defineRule({
    id: 'MN-003',
    level: 'W',
    title: 'derived-edit',
    description:
      'Capture found edits of derived values (version keys, history, version fragments, x-aspec-versions, supersede links, the root index, the inventory, the header) and ignored them.',
    fixability: 'safe',
    action: 'None needed; apply restores them.',
    templates: { derived: 'An edit of a derived value was ignored; apply derives it.' },
  }),
  defineRule({
    id: 'MN-004',
    level: 'E',
    title: 'rename-unmatched',
    description: 'A --rename names no removal and addition in the captured differences.',
    fixability: 'manual',
    action: 'Check the path and the new name of the --rename.',
    templates: {
      unmatched: 'The rename matches no removal and addition in the captured edits.',
      malformed: 'The rename is not <file>#<pointer>=<key>, <old file>=<new file> or <route>=<route>.',
    },
  }),
  defineRule({
    id: 'MN-005',
    level: 'E',
    title: 'unparsable-tree-file',
    description:
      'A tree file has conflict markers or does not parse, or a model file does not have exactly one version key, so its edits cannot be captured.',
    fixability: 'manual',
    action: 'Resolve the file, or drop it with aspec migration apply --discard <file>.',
    templates: {
      unparsable: 'The tree file has conflict markers or does not parse.',
      'version-keys': 'The model file does not have exactly one version key, so its content is unknown.',
    },
  }),
  defineRule({
    id: 'MN-006',
    level: 'W',
    title: 'reorder-captured',
    description:
      'Capture recorded a reorder of an index-addressed array, or members moved relative to each other inside an ordered map or keyed array (an order no add expresses), as one update of the whole node. A member inserted between others is an add instead: its position is dropped and apply appends it.',
    fixability: 'manual',
    action:
      'Avoid reorders, or accept that a rebase treats the node as one value (concurrent edits inside it conflict).',
    templates: {
      reorder: 'A reorder of an index-addressed array was captured as one update.',
      moved: 'Members moved inside an ordered map or keyed array were captured as one update of the whole node.',
    },
  }),
  defineRule({
    id: 'MN-007',
    level: 'E',
    title: 'watch-edit',
    description: 'Uncaptured tree edits appeared while apply --watch was running; watch mode never discards them.',
    fixability: 'manual',
    action: 'Record them (aspec migration capture) or drop them (aspec migration apply --discard).',
    templates: { uncaptured: 'Uncaptured tree edits appeared during apply --watch.' },
  }),
  defineRule({
    id: 'MN-008',
    level: 'E',
    title: 'empty-migration',
    description: '`prepare` was run on a migration without changes.',
    fixability: 'manual',
    action: 'Write the change, or delete the branch.',
    templates: { empty: 'The migration has no changes.' },
  }),
  defineRule({
    id: 'MN-009',
    level: 'E',
    title: 'base-missing',
    description:
      'The commit recorded-change verification compares with is not available locally: the base commit of the open migration, or the parent commit on the target branch in a shallow clone. Verification never passes without it.',
    fixability: 'manual',
    action:
      'Fetch the history: git fetch (a shallow clone: git fetch --unshallow; in CI check out with fetch-depth: 0).',
    condition: 'missing',
    templates: {
      'base-missing': 'The base commit of the migration is not available.',
      shallow: 'The repository is a shallow clone: the parent commit to verify against is not available.',
    },
  }),
  defineRule({
    id: 'MN-010',
    level: 'E',
    title: 'interrupted-before-capture',
    description:
      'Capture found an interrupted transaction and rolled it back: the working tree is back where the interrupted command started, so comparing it now would record that command being undone.',
    fixability: 'manual',
    action: 'Run the interrupted command again (aspec migration apply), then capture.',
    templates: { 'rolled-back': 'An interrupted transaction was rolled back; capture recorded nothing.' },
  }),
  defineRule({
    id: 'MN-011',
    level: 'E',
    title: 'base-without-tree',
    description:
      'The base commit of the migration holds no tree (no aspec.yaml): it precedes aspec init, so applying the migration on it would delete the whole tree.',
    fixability: 'manual',
    action: 'Base the migration on a commit after aspec init: aspec migration new <tag> "<title>" --target <ref>.',
    condition: 'missing',
    templates: { 'base-without-tree': 'The base commit holds no aspec tree; nothing was written.' },
  }),
  defineRule({
    id: 'MN-012',
    level: 'E',
    title: 'migration-not-applied',
    description:
      'Capture was run while the migration had changed since it was last applied: the working tree still shows the previous apply, so comparing it with the changed migration would record the migration edits undone.',
    fixability: 'manual',
    action: 'Apply the migration first (aspec migration apply), then edit the tree and capture.',
    templates: { changed: 'The migration changed since it was last applied; capture recorded nothing.' },
  }),
];

/** Every rule the migrate module reports: the RV family, the MN rules and the transaction rules. */
export const MIGRATE_REGISTRY = createRuleRegistry([...RV_RULES, ...MN_RULES, ...TXN_RULES]);
