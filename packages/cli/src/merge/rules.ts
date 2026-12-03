/**
 * The MG family (AD §12.7): merge conflicts and automatic merge decisions. The per-file driver reports MG-001, MG-002,
 * MG-003, MG-006, MG-007, MG-009, MG-011 and MG-013; MG-004, MG-005, MG-008 and MG-010 belong to the tree-level merge
 * and are defined here so every module reports the same definitions. AD §12.7 has no MG-012.
 */
import { defineRule, type RuleDef } from '../report/index.ts';

const REBASE = 'Run aspec rebase: it rebuilds derived content (versions, history) from the migrations.';
const CHOOSE = 'Keep the current or the incoming side, or edit the block, then remove the markers.';
const DERIVED = 'Both sides changed derived content (versions, history entries, version fragments); run aspec rebase.';

export const MERGE_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'MG-001',
    level: 'E',
    title: 'value-conflict',
    description:
      'Both sides changed the same scalar or opaque value (example, default, const, extension) differently, or changed a node into different kinds of values.',
    fixability: 'manual',
    action: CHOOSE,
    templates: { value: 'Both sides changed the same value differently.', derived: DERIVED },
  }),
  defineRule({
    id: 'MG-002',
    level: 'E',
    title: 'removed-changed',
    description: 'One side removed a node the other side changed.',
    fixability: 'manual',
    action: 'Keep the node with the changes of the other side, or delete it.',
    templates: { 'removed-changed': 'One side removed a node the other side changed.', derived: DERIVED },
  }),
  defineRule({
    id: 'MG-003',
    level: 'E',
    title: 'added-differently',
    description: 'Both sides added the same key, identity or file with different content; the content is never united.',
    fixability: 'manual',
    action: CHOOSE,
    templates: { added: 'Both sides added the same key, identity or file with different content.', derived: DERIVED },
  }),
  defineRule({
    id: 'MG-004',
    level: 'E',
    title: 'dangling-reference',
    description: 'A target was removed or renamed on one side and referenced on the other.',
    fixability: 'manual',
    action: 'Restore the target, or change the reference.',
    templates: { dangling: 'A reference names a target the other side removed or renamed.' },
  }),
  defineRule({
    id: 'MG-005',
    level: 'E',
    title: 'identity-collision',
    description: 'Different entities have the same identity (route, operationId, public name).',
    fixability: 'manual',
    action: 'Rename one of them.',
    templates: { collision: 'Two different entities have the same identity.' },
  }),
  defineRule({
    id: 'MG-006',
    level: 'E',
    title: 'reorder-conflict',
    description: 'Both sides reordered a protected sequence (enum, tags, servers, composition members) differently.',
    fixability: 'manual',
    action: CHOOSE,
    templates: { reorder: 'Both sides reordered the same sequence differently.' },
  }),
  defineRule({
    id: 'MG-007',
    level: 'E',
    title: 'text-overlap',
    description: 'Both sides edited overlapping lines of one text field (description, summary, title) or comment.',
    fixability: 'manual',
    action: 'Edit the text so it keeps both intentions, then remove the markers.',
    templates: {
      text: 'Both sides edited overlapping lines of the same text field.',
      comment: 'Both sides edited overlapping lines of the same comment.',
    },
  }),
  defineRule({
    id: 'MG-008',
    level: 'E',
    title: 'rename-rename',
    description: 'An entity was renamed differently on each side.',
    fixability: 'manual',
    action: 'Choose one name.',
    templates: { renamed: 'The same entity was renamed differently on each side.' },
  }),
  defineRule({
    id: 'MG-009',
    level: 'W',
    title: 'text-fallback',
    description:
      'The semantic merge could not run on the file (a side does not parse, holds conflict markers, or the merge failed), so the file was merged line by line.',
    fixability: 'manual',
    action: 'Resolve any markers by hand, then check the file (aspec check).',
    templates: {
      parse: 'A side does not parse as YAML; the file was merged line by line.',
      markers: 'A side holds conflict markers; the file was merged line by line.',
      internal: 'The semantic merge failed; the file was merged line by line.',
      unreadable: 'An input file could not be read; the file was left as a conflict.',
    },
  }),
  defineRule({
    id: 'MG-010',
    level: 'E',
    title: 'new-blocking-finding',
    description: 'The merge result has a blocking finding that neither parent had.',
    fixability: 'manual',
    action: 'Fix it as the underlying rule says.',
    templates: { finding: 'The merge result has a blocking finding neither parent had.' },
  }),
  defineRule({
    id: 'MG-011',
    level: 'I',
    title: 'automatic-decision',
    description:
      'An automatic decision worth reviewing: both sides inserted at the same place (current first), an edited element was paired with its base element, both sides edited one text or comment without overlap.',
    fixability: 'manual',
    action: 'Review only.',
    templates: {
      'insertions-at-same-position': 'Both sides inserted at the same place; current comes first.',
      paired: 'A removed and an added element were merged as one edited element.',
      'text-diff3': 'Both sides edited one text field; the edits were merged line by line.',
      'comment-diff3': 'Both sides edited one comment; the edits were merged line by line.',
    },
  }),
  defineRule({
    id: 'MG-013',
    level: 'E',
    title: 'linked-pair',
    description:
      'Each side changed a different node of one linked pair (required and properties, default or examples and type, enum or bounds, discriminator mapping and members, route template and path parameters).',
    fixability: 'manual',
    action: 'Keep the current or the incoming side of the whole pair, or edit both nodes together.',
    templates: { linked: 'Each side changed a different node of one linked pair.' },
  }),
];

/** Note in the action of derived conflicts. */
export const REBASE_ACTION = REBASE;
