/**
 * The BD family (AD §11.3, §14.2): what composition and the bundle report. BD-001 to BD-005 are AD's; BD-006 is the
 * report AD §5.6 asks of the bundle when inline schemas with one marker differ inside one file.
 */
import { defineRule, type RuleDef } from '../report/index.ts';

export const BD_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'BD-001',
    level: 'E',
    title: 'allof-conflict',
    description:
      'The allOf members or the $ref siblings of a projection contradict each other: no value satisfies the merged schema (allof-merge proved it), so the render bundle would hold false.',
    fixability: 'manual',
    action: 'Make the members compatible in a migration: loosen the tightening sibling or fix the base schema.',
    templates: {
      unsatisfiable:
        'The members of this composition contradict each other ({reason}); the merged schema accepts nothing.',
      combinator: 'Every oneOf/anyOf branch of this composition contradicts its sibling keywords.',
    },
  }),
  defineRule({
    id: 'BD-002',
    level: 'W',
    title: 'hierarchy-flattened',
    description:
      'A discriminator hierarchy (a schema with a discriminator whose subtypes extend it with allOf) is flattened in the render bundle; the generator bundle keeps it.',
    fixability: 'manual',
    action: 'Generate code from the generator bundle (<name>.generator.yaml), which keeps the hierarchy.',
    templates: {
      flattened: 'The discriminator hierarchy rooted at this schema is flattened in the render bundle.',
    },
  }),
  defineRule({
    id: 'BD-003',
    level: 'E',
    title: 'merge-coverage',
    description:
      'A composition has no exact merged form, a reference in it cannot be followed, a merge limit was reached or a value in it is malformed; the render bundle would keep it unmerged.',
    fixability: 'manual',
    action: 'Rewrite the composition so it merges exactly, or bundle with --allof keep.',
    templates: {
      kept: 'This composition has no exact merged form ({code}); it would stay unmerged in the render bundle.',
      unresolved: 'A reference inside this composition cannot be followed ({code}).',
      limit: 'A merge limit was reached at this composition ({code}); it would stay unmerged.',
      input: 'A malformed value inside this composition was ignored by the merge ({code}).',
    },
  }),
  defineRule({
    id: 'BD-004',
    level: 'E',
    title: 'output-invalid',
    description:
      'The bundled document is not a valid OpenAPI 3.1 document although the tree passed its checks: an internal defect of the bundle.',
    fixability: 'manual',
    action: 'Report the defect with the bundle report; bundle with --skip-check only for previews.',
    condition: 'internal',
    templates: {
      'openapi-version': 'The bundled document does not declare OpenAPI 3.1.',
      info: 'The bundled document has no info title or version.',
      'external-ref': 'The bundled document still holds a reference to another file.',
      'unresolved-ref': 'A reference of the bundled document does not resolve inside it.',
      'tree-only': 'The bundled document still holds a tree-only x-aspec extension.',
      lint: 'The bundled document breaks an OpenAPI rule of the lint engine that the tree passes.',
    },
  }),
  defineRule({
    id: 'BD-005',
    level: 'E',
    title: 'non-deterministic',
    description: 'Two bundles of the same tree produced different bytes (--verify): an internal defect of the bundle.',
    fixability: 'manual',
    action: 'Report the defect with both outputs.',
    condition: 'internal',
    templates: { differs: 'Two bundles of the same tree differ.' },
  }),
  defineRule({
    id: 'BD-006',
    level: 'W',
    title: 'marker-variants',
    description:
      'Inline schemas with the same x-aspec-schema marker differ inside one file, so the bundle hoists them under numbered component names (AD §5.6).',
    fixability: 'manual',
    action: 'Make the copies identical in a migration, or give the differing ones their own marker.',
    templates: {
      variants: 'Inline schemas with the same marker differ inside this file; their component names are numbered.',
    },
  }),
];
