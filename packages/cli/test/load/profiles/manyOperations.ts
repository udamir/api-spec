/**
 * `many-operations`: 5,000 endpoints over 600 component schemas in shared mode (full scale). Every object schema is the
 * body of two resources (so it stays a `schemas/` file), references one enum (a `types/` file) and, in chains of ten,
 * the next object schema.
 */
import type { Json } from '../../../src/util/index.ts';
import { allPaths, contract, enumSchema, objectSchema, type ResourceSpec } from '../openapi.ts';
import type { Generated, Profile, Scale } from '../profile.ts';
import { prng } from '../prng.ts';

interface Size {
  readonly resources: number;
  readonly objects: number;
  readonly enums: number;
  readonly groups: number;
}

const SIZES: Record<Scale, Size> = {
  smoke: { resources: 40, objects: 20, enums: 5, groups: 4 },
  full: { resources: 1000, objects: 500, enums: 100, groups: 20 },
};

/** Object schemas `Model<i>` with enum `Kind<i mod enums>` and the next model in chains of `chain`. */
export function modelSchemas(
  seed: string,
  size: { objects: number; enums: number; chain: number },
): Record<string, Json> {
  const rng = prng(seed);
  const schemas: Record<string, Json> = {};
  for (let i = 0; i < size.enums; i++) schemas[`Kind${i}`] = enumSchema(`KIND${i}`, rng.between(3, 8));
  for (let i = 0; i < size.objects; i++) {
    const refs: Record<string, string> = { kind: `Kind${i % size.enums}` };
    if (i % size.chain !== size.chain - 1 && i + 1 < size.objects) refs['related'] = `Model${i + 1}`;
    schemas[`Model${i}`] = objectSchema({ rng, description: `Model ${i}.`, scalars: rng.between(4, 12), refs });
  }
  return schemas;
}

/** Resource `r`: five CRUD operations on `Model<r mod objects>` under `/api/v1/grp<g>/res<r>`. */
export function resources(size: { resources: number; objects: number; groups: number }): ResourceSpec[] {
  return Array.from({ length: size.resources }, (_, r) => ({
    segments: [`grp${r % size.groups}`, `res${r}`],
    name: `Res${r}`,
    schema: `Model${r % size.objects}`,
    tag: `grp${r % size.groups}`,
    operations: 5,
  }));
}

function generateSize(size: Size): Generated {
  const specs = resources(size);
  const schemas = modelSchemas('many-operations', { ...size, chain: 10 });
  const paths = allPaths(specs);
  const tags = Array.from({ length: size.groups }, (_, g) => `grp${g}`);
  return {
    input: contract({ title: 'many-operations', paths, schemas, tags }),
    migrations: [],
    edits: [],
    expectedFiles: ['schemas/Model0.yaml', 'types/Kind0.yaml'],
    shape: { endpoints: size.resources * 5, schemas: size.objects + size.enums + 1 },
  };
}

export const MANY_OPERATIONS: Profile = {
  name: 'many-operations',
  stresses: 'init, check, bundle, assemble',
  generate: (scale) => generateSize(SIZES[scale]),
  history: 'branch',
  steps: ['init', 'check', 'fix-plan', 'bundle', 'diff', 'merge-file'],
  pending: [],
  sweep: {
    unit: 'endpoints',
    sizes: { smoke: [200, 400, 800, 1600], full: [500, 1000, 2000, 5000, 10000] },
    generate: (n) => {
      const count = Math.max(1, Math.round(n / 5));
      return generateSize({
        resources: count,
        objects: Math.max(1, Math.round(count / 2)),
        enums: Math.max(1, Math.round(count / 10)),
        groups: 20,
      });
    },
  },
};
