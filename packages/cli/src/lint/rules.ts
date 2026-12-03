/**
 * The rules `check` adds to the RV family (AD §11.3, §5.3, §5.5): references (RF), schemas (SC), projections (ME),
 * sharing (IS), names (TR), examples (EX). The OpenAPI rules of the lint engine (OA and the engine-backed SC/EX rules)
 * are in `engineRules.ts`. Templates hold CLI-authored words only; API content goes in typed finding fields.
 */
import { defineRule, type RuleDef } from '../report/index.ts';
import { ENGINE_RULES } from './engineRules.ts';

const EDIT = 'Change the node in the migration.';
const REAPPLY = 'Re-apply the migration (aspec migration apply).';

const REFERENCE_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'RF-001',
    level: 'E',
    title: 'local-boundary',
    description: 'A reference leaves the tree: a remote URI, an absolute path, or a path above the repository root.',
    fixability: 'manual',
    action: 'Reference a tree file with a relative path in the migration.',
    templates: {
      remote: 'The reference is a remote URI.',
      absolute: 'The reference is an absolute path.',
      'outside-root': 'The reference leaves the repository root.',
    },
  }),
  defineRule({
    id: 'RF-002',
    level: 'E',
    title: 'target-exists',
    description: 'A reference names a file that is not in the tree, or a pointer that does not exist in its target.',
    fixability: 'manual',
    action: 'Point the reference at an existing file and node in the migration.',
    templates: {
      'missing-file': 'The referenced file does not exist in the tree.',
      'missing-pointer': 'The referenced pointer does not exist in the target file.',
    },
  }),
  defineRule({
    id: 'RF-004',
    level: 'E',
    title: 'reference-form',
    description:
      'A reference has a forbidden form (AD §5.5): a #/components pointer, a same-file pointer, a plain-name fragment, a malformed URI or pointer, $defs, or a link operationRef.',
    fixability: 'manual',
    action: 'Reference the file relatively with a JSON Pointer fragment; move $defs entries to their own files.',
    templates: {
      'components-pointer': 'The reference is a #/components pointer; the tree references files.',
      'same-file': 'The reference points into the same file.',
      'plain-name': 'The fragment is a plain name, not a JSON Pointer.',
      malformed: 'The reference is not a well-formed relative URI with a JSON Pointer fragment.',
      defs: 'The schema uses $defs; each definition is a file of its own.',
      'operation-ref': 'The link uses operationRef; links name operations by operationId.',
    },
  }),
];

const SCHEMA_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'SC-010',
    level: 'E',
    title: 'schema-identifiers',
    description: 'A schema uses $id, $anchor, $dynamicRef, $dynamicAnchor, or a $schema other than the 3.1 dialect.',
    fixability: 'manual',
    action: 'Remove the keyword in the migration; reference files instead.',
    templates: {
      id: 'The schema declares $id.',
      anchor: 'The schema declares $anchor.',
      'dynamic-ref': 'The schema uses $dynamicRef.',
      'dynamic-anchor': 'The schema declares $dynamicAnchor.',
      'foreign-schema': 'The schema declares a $schema other than the JSON Schema 2020-12 dialect.',
    },
  }),
  defineRule({
    id: 'SC-011',
    level: 'N',
    title: 'implicit-mapping',
    description:
      'A discriminator does not list every selectable schema in mapping, so a rename would change a wire value.',
    fixability: 'safe',
    action: 'Make the mapping explicit (aspec fix --write).',
    templates: { 'implicit-mapping': 'The discriminator mapping does not list {count} selectable schema(s).' },
  }),
  defineRule({
    id: 'SC-012',
    level: 'E',
    title: 'type-reference-sibling',
    description:
      'A validation keyword sits next to a reference into types/ or to an error model; only annotations may (description, deprecated, readOnly, writeOnly, examples, title, $comment).',
    fixability: 'manual',
    action: 'Write an inline schema with x-aspec-derived-from, or drop the validation keywords, in the migration.',
    templates: { 'validation-sibling': 'A validation keyword sits next to a reference to a type or an error model.' },
  }),
  defineRule({
    id: 'SC-013',
    level: 'E',
    title: 'default-invalid',
    description: 'A default value is not valid against its schema (JSON Schema 2020-12).',
    fixability: 'manual',
    action: 'Correct or remove the default in the migration.',
    templates: { 'default-invalid': 'The default value is not valid against its schema.' },
  }),
];

const PROJECTION_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'ME-004',
    level: 'E',
    title: 'projection-loosens',
    description:
      'A projection sibling loosens or retypes its target (a higher maximum, a lower minimum, a wider enum, another type); siblings only narrow.',
    fixability: 'manual',
    action: 'Widen the base schema instead, or tighten the sibling, in the migration.',
    templates: {
      loosens: 'A projection sibling loosens a constraint of its target.',
      'type-change': 'A projection sibling changes the type of its target.',
    },
  }),
  defineRule({
    id: 'ME-007',
    level: 'E',
    title: 'projection-required',
    description:
      'A projection requires a field it excludes (false), or a field neither the target nor the projection defines.',
    fixability: 'manual',
    action: EDIT,
    templates: {
      'required-excluded': 'A field is required and excluded in the same projection.',
      'required-undefined': 'A required field is defined neither by the target nor by the projection.',
    },
  }),
  defineRule({
    id: 'ME-009',
    level: 'E',
    title: 'false-outside-projection',
    description: 'A property is excluded with false in a schema that is not a projection (no $ref to narrow).',
    fixability: 'manual',
    action: 'Remove the property in the migration.',
    templates: { 'false-outside': 'A property is excluded with false outside a projection.' },
  }),
  defineRule({
    id: 'ME-010',
    level: 'W',
    title: 'projection-adds-field',
    description:
      'A projection adds a scalar field its target does not define; it most likely belongs in the base schema.',
    fixability: 'manual',
    action: 'Add the field to the base schema in the migration.',
    templates: { 'added-field': 'The projection adds a field its target does not define.' },
  }),
  defineRule({
    id: 'ME-011',
    level: 'E',
    title: 'closed-projection',
    description: 'A closed projection (unevaluatedProperties: false) keeps a field its target does not define.',
    fixability: 'manual',
    action: EDIT,
    templates: { 'unknown-field': 'The closed projection keeps a field its target does not define.' },
  }),
];

const SHARING_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'IS-002',
    level: 'E',
    title: 'isolated-reference',
    description:
      'Isolated mode: an endpoint references a schemas/ file other than an error model from an error response or a recursive file.',
    fixability: 'manual',
    action: 'Inline the schema in the migration.',
    templates: { 'shared-schema': 'An endpoint references a shared schema file in isolated mode.' },
  }),
  defineRule({
    id: 'IS-003',
    level: 'E',
    title: 'enum-file',
    description: 'A file used as an enum is not a pure enum: one scalar type, the values, and annotations only.',
    fixability: 'manual',
    action: EDIT,
    templates: {
      'keyword-not-allowed': 'The keyword is not allowed in an enum file.',
      'enum-type': 'An enum file has exactly one scalar type, optionally with null.',
      'nullable-without-null': 'The enum type allows null but null is not among the values.',
    },
  }),
  defineRule({
    id: 'IS-009',
    level: 'E',
    title: 'error-model-use',
    description: 'An error model is reached from a request, a parameter or a success response.',
    fixability: 'manual',
    action: 'Use an inline copy, or split the model, in the migration.',
    templates: { 'error-model-use': 'An error model is used outside an error response.' },
  }),
  defineRule({
    id: 'IS-010',
    level: 'E',
    title: 'type-file',
    description:
      'A types/ file is neither an enum nor a single scalar type with the allowed keywords (validation and annotations).',
    fixability: 'manual',
    action: EDIT,
    templates: { 'keyword-not-allowed': 'The keyword is not allowed in a simple type file.' },
  }),
  defineRule({
    id: 'IS-011',
    level: 'W',
    title: 'header-parameter',
    description:
      'A header parameter OpenAPI ignores (Accept, Content-Type, Authorization) or one that carries credentials (lint.credentialHeaderPatterns).',
    fixability: 'manual',
    action: 'Use a security scheme or media types in the migration.',
    templates: {
      ignored: 'OpenAPI ignores this header parameter.',
      credential: 'The header parameter carries credentials; use a security scheme.',
    },
  }),
  defineRule({
    id: 'IS-012',
    level: 'W',
    title: 'copy-drift',
    description:
      'Members of a copy group (inline schemas with the same x-aspec-schema) differ structurally from the reference member.',
    fixability: 'manual',
    action:
      'Apply the change to all members, or rename the marker of the one that diverges on purpose, in the migration.',
    templates: { 'copy-drift': 'The copy differs structurally from the reference member of its copy group.' },
  }),
  defineRule({
    id: 'IS-015',
    level: 'I',
    title: 'response-drift',
    description: 'Response copies (the same x-aspec-response) differ.',
    fixability: 'manual',
    action: 'Apply the change to all copies, or rename the marker of the one that diverges on purpose.',
    templates: { 'response-drift': 'The response copy differs from the reference member of its group.' },
  }),
];

const NAME_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'TR-003',
    level: 'N',
    title: 'name-encoding',
    description: 'A file or folder name is not in canonical encoding (AD §11.3 Names).',
    fixability: 'safe',
    action: 'Rename the file with a root rename in the migration (aspec fix --write).',
    templates: { 'name-encoding': 'The file or folder name is not in canonical encoding.' },
  }),
  defineRule({
    id: 'TR-004',
    level: 'E',
    title: 'case-collision',
    description: 'Two paths collide after ASCII case folding (they cannot coexist on case-insensitive file systems).',
    fixability: 'manual',
    action: 'Rename one of the files in the migration.',
    templates: { 'case-collision': 'The path collides with another path after ASCII case folding.' },
  }),
  defineRule({
    id: 'TR-010',
    level: 'E',
    title: 'route-collision',
    description: 'Two endpoints have the same route or equivalent path templates.',
    fixability: 'manual',
    action: 'Change the route of one endpoint in the migration.',
    templates: { 'route-collision': 'Another endpoint has the same route or an equivalent path template.' },
  }),
  defineRule({
    id: 'TR-013',
    level: 'E',
    title: 'schema-name-collision',
    description: 'Two schemas have the same public name: file names in schemas/ and types/, or a marker and a file.',
    fixability: 'manual',
    action: 'Rename one of the schemas in the migration.',
    templates: {
      'file-name': 'Another schema file has the same name.',
      marker: 'An inline schema marker has the name of a schema file.',
    },
  }),
  defineRule({
    id: 'TR-015',
    level: 'E',
    title: 'length-budget',
    description:
      'A name over 120 bytes, or a path over the length budget (259 minus layout.clonePrefixLength, default 199).',
    fixability: 'manual',
    action: 'Shorten the name in the migration.',
    templates: {
      name: 'A file or folder name is longer than {limit} bytes.',
      path: 'The path is longer than {limit} characters.',
    },
  }),
  defineRule({
    id: 'TR-016',
    level: 'N',
    title: 'root-index',
    description: 'The paths and webhooks index of openapi.yaml differs from the one derived from the endpoint files.',
    fixability: 'safe',
    action: REAPPLY,
    templates: { 'root-index': 'The root index of openapi.yaml differs from the endpoint files.' },
  }),
];

const EXAMPLE_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'EX-005',
    level: 'E',
    title: 'contextual-validity',
    description:
      'An example (media type, parameter, header or schema examples) does not validate against the schema of its position.',
    fixability: 'manual',
    action: 'Correct the example or the schema in the migration.',
    templates: { invalid: 'The example does not validate against the schema of its position.' },
  }),
];

/** Every rule `check` defines beyond the core, RV, layout and transaction rules. */
export const LINT_RULES: readonly RuleDef[] = [
  ...REFERENCE_RULES,
  ...SCHEMA_RULES,
  ...PROJECTION_RULES,
  ...SHARING_RULES,
  ...NAME_RULES,
  ...EXAMPLE_RULES,
  ...ENGINE_RULES,
];

/**
 * Rules whose level the manifest may override (`lint.severities`) and that a lint exception may waive. Rules that
 * guard the tree's integrity (parse, references, versions, migrations, names) never yield to the manifest.
 */
export const CONFIGURABLE: ReadonlySet<string> = new Set([
  ...ENGINE_RULES.map((rule) => rule.id),
  'EX-005',
  'IS-011',
  'IS-012',
  'IS-015',
  'ME-010',
  'RV-008',
  'SC-011',
]);
