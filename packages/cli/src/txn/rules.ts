/**
 * Runtime rules of transactions (the RT family is an aspec addition, see `report`): a stale input, a gate refusal and a
 * recovered interrupted transaction are findings like every other refusal.
 */
import { defineRule, type RuleDef } from '../report/index.ts';

export const TXN_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'RT-005',
    level: 'E',
    title: 'stale-input',
    description:
      'An input file changed between planning and writing (another process or an editor wrote it); nothing was written.',
    fixability: 'manual',
    action: 'Run the command again.',
    templates: { 'stale-input': 'An input file changed while the command ran; nothing was written.' },
  }),
  defineRule({
    id: 'RT-006',
    level: 'E',
    title: 'gate-refused',
    description:
      'The gate of the transaction refused the staged result (a preservation failure or a planner defect); nothing was written. The findings of the gate explain why.',
    fixability: 'manual',
    action: 'Read the gate findings; report a planner defect with the report.',
    condition: 'internal',
    templates: {
      refused: 'The {mode} gate refused the result; nothing was written.',
      'not-idempotent': 'Planning again on the staged result produced further edits; nothing was written.',
    },
  }),
  defineRule({
    id: 'RT-007',
    level: 'I',
    title: 'recovered',
    description:
      'An interrupted transaction was found and recovered before this command ran: rolled back, discarded or completed.',
    fixability: 'manual',
    action: 'None needed; check the files the finding lists.',
    templates: { recovered: 'An interrupted transaction was recovered before this command ran.' },
  }),
  defineRule({
    id: 'RT-008',
    level: 'E',
    title: 'pending-transaction',
    description:
      'A writing command was interrupted while it wrote the tree, so the working tree may be half-written. Read-only commands never recover it (they do not write); their result would describe a tree no command produced.',
    fixability: 'manual',
    action:
      'Run a writing command (the interrupted one, or aspec migration apply): it rolls the transaction back first.',
    condition: 'missing',
    templates: { pending: 'An interrupted transaction left the working tree half-written; nothing was checked.' },
  }),
];
