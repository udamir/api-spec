/**
 * The JSON Schema of migration files (AD §6.6: "A JSON Schema for the file ships with the CLI, so editors validate and
 * complete it"; `aspec rules --migration-schema`). It states the structure; `parseMigration` checks the same structure
 * with precise RV-013 templates plus the conditions a schema cannot state (one node in two lists, derived values).
 */
import type { JsonObject } from '../util/index.ts';

const NOTE = { type: 'string', description: 'Free text shown in the diff and the changelog.' };
const PATH = {
  type: 'string',
  pattern: '^(/[^/]*)*$',
  description:
    'JSON Pointer from the root of the file content, with identity selectors for keyed arrays: /parameters/[in=query,name=limit], /required/[=name].',
};
const FILE = {
  type: 'string',
  minLength: 1,
  pattern: '^(?!/)(?!.*(^|/)\\.{1,2}(/|$))(?!.*//)[^\\\\\\u0000]+$',
  description: 'Repository path.',
};

const item = (required: readonly string[], properties: JsonObject): JsonObject => ({
  type: 'object',
  additionalProperties: false,
  required: [...required],
  properties: { path: PATH, note: NOTE, ...properties },
});

const list = (items: JsonObject): JsonObject => ({ type: 'array', items });

const CONFLICT_COMMON = {
  id: { type: 'string', minLength: 1 },
  kind: { enum: ['K1', 'K2', 'K3', 'K4', 'K5'] },
  file: FILE,
  path: PATH,
  targetMigration: { type: 'string' },
  note: NOTE,
};

/** JSON Schema 2020-12 of `migrations/<tag>.yaml`. */
export const MIGRATION_SCHEMA: JsonObject = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'aspec migration (migrations/<tag>.yaml)',
  type: 'object',
  additionalProperties: false,
  required: ['migration', 'tag', 'title', 'changes'],
  properties: {
    migration: { type: 'string', minLength: 1, description: 'Equal to tag and to the file name.' },
    tag: { type: 'string', minLength: 1, description: 'The ticket id; matches change.tagPattern; never BASELINE.' },
    title: { type: 'string', minLength: 1, description: 'The intent of the change, for the changelog.' },
    base: {
      type: 'string',
      description: 'Target commit the migration was last applied on (written by apply and rebase).',
    },
    changes: { type: 'array', items: { $ref: '#/$defs/group' } },
    conflict: { type: 'array', items: { $ref: '#/$defs/conflict' } },
    resolutions: { type: 'array', items: { $ref: '#/$defs/resolution' } },
  },
  $defs: {
    group: {
      type: 'object',
      additionalProperties: false,
      required: ['file'],
      properties: {
        file: FILE,
        new: { const: true },
        from: FILE,
        content: { description: 'Content of a new file (without derived values).' },
        delete: { const: true },
        note: NOTE,
        rename: list(item(['path', 'to'], { to: { type: 'string', minLength: 1 } })),
        remove: list(item(['path'], {})),
        update: list(item(['path', 'value'], { value: {} })),
        add: list(item(['path', 'value'], { value: {} })),
      },
    },
    conflict: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'kind', 'file', 'path', 'change'],
      properties: {
        ...CONFLICT_COMMON,
        change: {
          type: 'object',
          additionalProperties: false,
          required: ['group', 'list', 'index'],
          properties: {
            group: { type: 'integer', minimum: 0 },
            list: { enum: ['rename', 'remove', 'update', 'add', 'new', 'delete'] },
            index: { type: 'integer', minimum: 0 },
          },
        },
        base: {},
        target: {},
        migration: {},
        endpoints: { type: 'array', items: { type: 'string' } },
      },
    },
    resolution: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'kind', 'file', 'path', 'take'],
      properties: { ...CONFLICT_COMMON, take: { enum: ['target', 'migration', 'value', 'drop'] }, value: {} },
    },
  },
};
