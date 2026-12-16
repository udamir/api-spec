/**
 * `many-changes`: one migration with 5,000 changes over 1,000 files (full scale): five non-breaking changes to every
 * object schema file and to as many endpoint files. The tree is the many-operations shape: each object schema is the
 * body of two resources, the list operation of a changed resource and the list and create operations of another. The
 * create operation keeps every schema a `schemas/` file: the two identical list responses become one shared view, which
 * alone would be the schema's only user and inline it.
 */
import type { ChangeGroup } from '../../../src/migrate/index.ts';
import { allPaths, contract, crudEndpointFile, type ResourceSpec } from '../openapi.ts';
import type { Generated, Profile, Scale } from '../profile.ts';
import { modelSchemas, resources } from './manyOperations.ts';

interface Size {
  readonly objects: number;
  readonly enums: number;
  readonly groups: number;
}

const SIZES: Record<Scale, Size> = {
  smoke: { objects: 50, enums: 5, groups: 5 },
  full: { objects: 500, enums: 50, groups: 20 },
};

/** Five additive changes to an object schema `Model<i>` (its `p0` always exists). */
export function schemaChanges(i: number, label: string): ChangeGroup {
  return {
    file: `schemas/Model${i}.yaml`,
    update: [
      { path: '/description', value: `Model ${i}, ${label}.` },
      { path: '/properties/p0/description', value: `Field p0 of model ${i}, ${label}.` },
    ],
    add: [
      { path: '/properties/p0/title', value: `P0 ${label}` },
      { path: '/properties/extraA', value: { type: 'string', description: `Added by ${label}.`, maxLength: 64 } },
      { path: '/properties/extraB', value: { type: 'integer', description: `Added by ${label}.`, minimum: 0 } },
    ],
  };
}

/** Five additive changes to a list endpoint. */
export function endpointChanges(spec: ResourceSpec, label: string): ChangeGroup {
  return {
    file: crudEndpointFile(spec, 'list'),
    update: [
      { path: '/summary', value: `list ${spec.name} (${label})` },
      { path: '/responses/200/description', value: `The page of ${spec.name}.` },
    ],
    add: [
      { path: '/description', value: `Lists ${spec.name}; ${label}.` },
      { path: '/externalDocs', value: { url: `https://docs.example.com/${spec.name}` } },
      {
        path: '/parameters/-',
        value: { name: 'cursor', in: 'query', description: 'Page cursor.', schema: { type: 'string' } },
      },
    ],
  };
}

function generateSize(size: Size): Generated {
  const specs = resources({ resources: size.objects * 2, objects: size.objects, groups: size.groups }).map(
    (spec, r) => ({ ...spec, operations: r < size.objects ? 1 : 2 }),
  );
  const schemas = modelSchemas('many-changes', { ...size, chain: 10 });
  const tags = Array.from({ length: size.groups }, (_, g) => `grp${g}`);
  const changed = specs.slice(0, size.objects);
  const changes = [
    ...Array.from({ length: size.objects }, (_, i) => schemaChanges(i, 'LOAD-1')),
    ...changed.map((spec) => endpointChanges(spec, 'LOAD-1')),
  ];
  return {
    input: contract({ title: 'many-changes', paths: allPaths(specs), schemas, tags }),
    migrations: [{ migration: 'LOAD-1', tag: 'LOAD-1', title: 'Many changes over many files', changes }],
    edits: [],
    expectedFiles: changes.map((group) => group.file),
    shape: {
      endpoints: specs.reduce((sum, spec) => sum + spec.operations, 0),
      schemas: size.objects + size.enums + 1,
      files: changes.length,
      changes: changes.length * 5,
    },
  };
}

export const MANY_CHANGES: Profile = {
  name: 'many-changes',
  stresses: 'migration apply, capture, tidy, diff, changelog',
  generate: (scale) => generateSize(SIZES[scale]),
  history: 'branch',
  steps: [
    'init',
    'migration-apply',
    'check',
    'fix-plan',
    'bundle',
    'diff',
    'changelog',
    'migration-capture',
    'migration-tidy',
    'merge-file',
  ],
  pending: [],
  sweep: {
    unit: 'changed files',
    sizes: { smoke: [50, 100, 200], full: [125, 250, 500, 1000] },
    generate: (n) => generateSize({ objects: Math.round(n / 2), enums: Math.max(1, Math.round(n / 20)), groups: 20 }),
  },
};
