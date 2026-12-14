/**
 * The RV family: versions, history, migrations and the tree's folder and reference rules. One definition per
 * rule for every module that reports it (layout, graph, migrate, apply, check); a module that needs a new message adds
 * a template here. Templates hold CLI-authored words only; files, pointers and values go in typed finding fields.
 */
import { defineRule, type RuleDef } from '../report/index.ts';

const REAPPLY = 'Re-apply the migration (aspec migration apply).';
const EDIT_MIGRATION = 'Edit the migration.';

export const RV_RULES: readonly RuleDef[] = [
  defineRule({
    id: 'RV-001',
    level: 'E',
    title: 'stale-reference',
    description: 'A reference lacks the current model version or points inside a schema version.',
    fixability: 'safe',
    action: REAPPLY,
    templates: {
      'no-version': 'A reference into a model file has no version fragment.',
      'stale-version': 'A reference names a version of a model file that is not the current one.',
      'schema-fragment':
        'A schema reference must target the whole version. Promote the referenced fragment to a named schema.',
    },
  }),
  defineRule({
    id: 'RV-002',
    level: 'E',
    title: 'model-version',
    description:
      'A model file is not in the version-keyed form, or its version or history entry is not the one apply derives: content changed without a version move, a version moved without an entry, entries out of sequence, the wrong number moved.',
    fixability: 'safe',
    action: REAPPLY,
    templates: {
      'not-versioned': 'The model file does not have exactly one version key and a migrations section.',
      'history-entry': 'A history entry of the model file is malformed.',
      'history-sequence': 'The versions of the model file are not in sequence.',
      'version-mismatch': 'The current version of the model file is not the version apply derives.',
    },
  }),
  defineRule({
    id: 'RV-003',
    level: 'E',
    title: 'history-replay',
    description:
      "Applying a file's latest history entry to the previous version does not reproduce the current content.",
    fixability: 'safe',
    action: REAPPLY,
    templates: { replay: 'The latest history entry does not reproduce the current content.' },
  }),
  defineRule({
    id: 'RV-004',
    level: 'E',
    title: 'tag',
    description:
      'An entry without a tag, a tag not matching change.tagPattern, BASELINE used by a migration, or a migration whose tag differs from its file name or its migration field.',
    fixability: 'manual',
    action: 'Fix the tag in the migration.',
    templates: {
      'missing-tag': 'The migration has no tag.',
      'tag-pattern': 'The tag does not match change.tagPattern.',
      'baseline-reserved': 'The tag BASELINE is reserved for init.',
      'tag-file-name': 'The tag differs from the migration file name.',
      'tag-field': 'The tag differs from the migration field.',
      'invalid-pattern': 'change.tagPattern is not a valid regular expression.',
    },
  }),
  defineRule({
    id: 'RV-005',
    level: 'E',
    title: 'one-migration',
    description:
      'More than one migration on a branch, a merged migration modified or deleted, or migrations.yaml not the target inventory plus this migration.',
    fixability: 'manual',
    action: 'Restore the merged migration; keep one migration per branch.',
    templates: {
      'several-open': 'The branch has more than one open migration.',
      'merged-modified': 'A merged migration was modified or deleted.',
      inventory: 'migrations.yaml is not the target inventory plus this migration.',
      'tag-merged': 'A migration with this tag is already merged.',
    },
  }),
  defineRule({
    id: 'RV-006',
    level: 'E',
    title: 'breaking-endpoint',
    description:
      'A breaking change to an existing endpoint, including its removal without deprecation and a successor.',
    fixability: 'manual',
    action: 'Create the next endpoint version (aspec migrate version-endpoint).',
    templates: { breaking: 'The migration changes an existing endpoint in a breaking way.' },
  }),
  defineRule({
    id: 'RV-007',
    level: 'E',
    title: 'endpoint-versions',
    description: 'An endpoint without x-aspec-versions, or a version map that is not the one apply derives.',
    fixability: 'safe',
    action: REAPPLY,
    templates: {
      missing: 'The endpoint has no x-aspec-versions map.',
      malformed: 'The x-aspec-versions map is malformed or out of sequence.',
      mismatch: 'The x-aspec-versions map is not the one apply derives.',
    },
  }),
  defineRule({
    id: 'RV-008',
    level: 'W',
    title: 'view-use',
    description:
      'A shared view used by fewer than two operations, a single-use schema file in isolated mode, or the same inline projection or payload in two operations in shared mode.',
    fixability: 'conditional',
    action: 'Inline the view (aspec migrate inline-view) or extract it (aspec migrate extract-view).',
    templates: {
      'single-use': 'The schema file has only one user.',
      duplicate: 'The same inline projection appears in two files.',
    },
  }),
  defineRule({
    id: 'RV-009',
    level: 'E',
    title: 'target-moved',
    description: 'The target changed a file the migration or its cascade touches since base.',
    fixability: 'manual',
    action: 'Rebase the migration (aspec rebase).',
    templates: { 'target-changed': 'The target changed a file this migration touches since its base.' },
  }),
  defineRule({
    id: 'RV-010',
    level: 'E',
    title: 'supersede-links',
    description:
      'Supersede links missing, one-sided or dangling; a next endpoint version whose predecessor is not deprecated.',
    fixability: 'safe',
    action: REAPPLY,
    templates: {
      links: 'The supersede links between endpoint versions are missing, one-sided or dangling.',
      'not-deprecated': 'The predecessor of a new endpoint version is not deprecated.',
    },
  }),
  defineRule({
    id: 'RV-011',
    level: 'E',
    title: 'example-validity',
    description:
      'An example does not validate against its position after the migration, or a field the migration added appears in no example.',
    fixability: 'manual',
    action: 'Add or correct the example in the migration.',
    templates: {
      invalid: 'An example does not validate against its schema.',
      'field-without-example': 'A field the migration added appears in no example.',
    },
  }),
  defineRule({
    id: 'RV-012',
    level: 'E',
    title: 'change-path',
    description:
      "A change's path does not resolve to one node, enters a $ref target, addresses a keyed array by position, or is not in the layer that owns the node.",
    fixability: 'manual',
    action: 'Address the node where it is written (aspec locate).',
    templates: {
      unresolved: 'The change path does not resolve to a node.',
      'enters-ref': 'The change path continues into the target of a reference.',
      positional: 'The change path addresses a keyed array element by position.',
      ambiguous: 'The change path selector matches several elements.',
      'not-container': 'The change path continues below a scalar.',
      'wrong-layer': 'The change is not in the layer that owns the node.',
    },
  }),
  defineRule({
    id: 'RV-013',
    level: 'E',
    title: 'migration-structure',
    description:
      'A malformed migration: schema violation, a group without file, an unknown list, one node in two lists, fields beyond the change model, a root change other than a file rename, new with delete, a delete group with lists, a derived value written in the migration.',
    fixability: 'manual',
    action: EDIT_MIGRATION,
    templates: {
      schema: 'The migration does not match the migration schema.',
      'not-object': 'A migration element is not a mapping.',
      'not-list': 'A change list is not a list.',
      'missing-field': 'A required field is missing.',
      'unknown-field': 'A field is not part of the change model.',
      'bad-type': 'A field has the wrong type.',
      'bad-path': 'A change path is not a JSON Pointer with identity selectors.',
      'bad-file': 'A group file is not a canonical repository path.',
      'two-lists': 'One node is changed in two lists of the same group.',
      'root-change': 'A root change other than a file rename.',
      'new-with-delete': 'A group is both new and deleted.',
      'delete-with-lists': 'A deleted file group has change lists.',
      'new-without-source': 'A new file group has neither content nor from, or has both.',
      'content-without-new': 'A group has content or from without new: true.',
      'derived-value': 'The migration writes a value that apply derives.',
      'version-fragment': 'A reference in the migration names a version; apply sets versions.',
      'bad-conflict': 'A conflict block is malformed.',
      'bad-resolution': 'A resolution is malformed.',
      'duplicate-id': 'Two conflict blocks or resolutions share an id.',
    },
  }),
  defineRule({
    id: 'RV-014',
    level: 'E',
    title: 'folder-kind',
    description:
      'A file in the wrong folder for its kind: a schema file in api/, a non-example in examples/, a non-scheme in securitySchemes/, a non-type in types/, an example or scheme in schemas/.',
    fixability: 'manual',
    action: 'Move the file to the folder of its kind in the migration (a root rename).',
    templates: {
      'schema-in-api': 'A file in the endpoint folder is not an endpoint or an endpoint example file.',
      'not-example': 'A file in examples/ is not a map of examples.',
      'not-scheme': 'A file in securitySchemes/ is not a Security Scheme Object.',
      'not-type': 'A file in types/ is not an enum or a simple type.',
      'example-in-schemas': 'A file in schemas/ is an example file.',
      'scheme-in-schemas': 'A file in schemas/ is a security scheme.',
      'endpoint-outside-api': 'An endpoint file is outside the endpoint folder.',
      'not-yaml': 'A file in a tree folder is not a .yaml file.',
    },
  }),
  defineRule({
    id: 'RV-015',
    level: 'E',
    title: 'reference-direction',
    description:
      'A reference against the direction api → schemas → types, an endpoint referencing an endpoint, or a cycle between files other than a recursive group (a cycle of schema files in schemas/).',
    fixability: 'manual',
    action: 'Move the schema down a layer, or inline it.',
    templates: {
      direction: 'The reference goes against the direction api, schemas, types.',
      'endpoint-to-endpoint': 'An endpoint references another endpoint.',
      'foreign-examples': 'An endpoint references the example file of another endpoint.',
      cycle: 'Files reference each other in a cycle that is not a recursive group of schema files.',
    },
  }),
  defineRule({
    id: 'RV-016',
    level: 'E',
    title: 'unrecorded-change',
    description:
      'The tree differs from the base tree with the migration applied: a hand edit of a generated file or its header, a stale apply, a merge or resolution that added, dropped or altered a line.',
    fixability: 'conditional',
    action: 'Record the edit (aspec migration capture) or drop it (aspec migration apply --discard).',
    templates: {
      changed: 'The file differs from the tree the migration produces.',
      order: 'Only the order of the members differs from the tree the migration produces.',
      added: 'The file is not produced by the migration.',
      removed: 'A file the migration produces is missing.',
      header: 'The generated-file header is missing or changed.',
    },
  }),
  defineRule({
    id: 'RV-017',
    level: 'E',
    title: 'history-drift',
    description: 'The tree differs from every inventory migration replayed from the init commit.',
    fixability: 'manual',
    action: 'Investigate; restore the commit that broke the chain.',
    templates: { drift: 'The tree differs from the replayed history.' },
  }),
  defineRule({
    id: 'RV-018',
    level: 'W',
    title: 'ineffective-change',
    description:
      'A change with no effect at the base, or a remove and an add of the same content in one migration (probably a rename or move).',
    fixability: 'safe',
    action: 'Tidy the migration (aspec migration tidy).',
    templates: {
      'no-effect': 'The change has no effect at the base.',
      'remove-add': 'A remove and an add of the same content: probably a rename.',
    },
  }),
  defineRule({
    id: 'RV-019',
    level: 'E',
    title: 'precondition',
    description:
      "A change's precondition fails at the base: adding an existing node, removing or updating a missing one, renaming onto an existing key.",
    fixability: 'manual',
    action: 'Fix the change; after a rebase, resolve the conflict.',
    templates: {
      exists: 'The node to add already exists.',
      missing: 'The node to change does not exist.',
      'selector-mismatch': 'The added element does not have the identity its selector names.',
      'file-exists': 'The file to create already exists.',
      'file-missing': 'The file to change does not exist.',
    },
  }),
  defineRule({
    id: 'RV-020',
    level: 'E',
    title: 'open-conflict',
    description: 'A conflict block remains in the migration.',
    fixability: 'manual',
    action: 'Resolve the conflict (aspec resolve).',
    condition: 'conflicts',
    templates: { open: 'The migration has an unresolved conflict block.' },
  }),
];
