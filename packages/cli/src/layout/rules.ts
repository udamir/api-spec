/**
 * Layout rules beyond the RV family: the endpoint marker form. TR-005 is a rule of the reference linting design (AD §11.3
 * lists the TR rules aspec adds; the marker form check has no other home).
 */
import { defineRule, type RuleDef } from '../report/index.ts';

export const LAYOUT_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'TR-005',
    level: 'E',
    title: 'endpoint-marker',
    description:
      'An endpoint file has an x-aspec-endpoint that is not <METHOD> /<path>, an x-aspec-webhook that is not <METHOD> <name>, or both markers.',
    fixability: 'manual',
    action: 'Write the marker as <METHOD> /<path> (upper-case method) in the migration.',
    templates: { 'route-form': 'The endpoint marker is not <METHOD> <path>.' },
  }),
];
