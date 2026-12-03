/**
 * `wide-cascade`: one enum type referenced by base schemas, each narrowed by views, and the views are the response
 * bodies of 3,000 endpoints (full scale). The migration changes the type, so its cascade reaches every base, every view
 * and every endpoint.
 */
import type { Json } from '../../../src/util/index.ts';
import { contract, enumSchema, objectSchema, operation, ref } from '../openapi.ts';
import type { Generated, Profile, Scale } from '../profile.ts';
import { prng } from '../prng.ts';

interface Size {
  readonly bases: number;
  readonly viewsPerBase: number;
  readonly endpoints: number;
}

const SIZES: Record<Scale, Size> = {
  smoke: { bases: 3, viewsPerBase: 5, endpoints: 150 },
  full: { bases: 30, viewsPerBase: 10, endpoints: 3000 },
};

function schemas(size: Size): Record<string, Json> {
  const rng = prng('wide-cascade');
  const result: Record<string, Json> = { Status: enumSchema('STATUS', 6) };
  for (let b = 0; b < size.bases; b++) {
    result[`Base${b}`] = objectSchema({
      rng,
      description: `Base ${b}.`,
      scalars: rng.between(4, 8),
      refs: { status: 'Status' },
    });
    for (let v = 0; v < size.viewsPerBase; v++)
      result[`Base${b}View${v}`] = {
        $ref: `#/components/schemas/Base${b}`,
        description: `View ${v} of base ${b}.`,
        required: ['p0', 'status'],
      };
  }
  return result;
}

function paths(size: Size): Record<string, Json> {
  const views = size.bases * size.viewsPerBase;
  const result: Record<string, Json> = {};
  for (let j = 0; j < size.endpoints; j++) {
    const view = j % views;
    const name = `Base${Math.floor(view / size.viewsPerBase)}View${view % size.viewsPerBase}`;
    result[`/api/v1/wide/g${j % 20}/w${j}`] = {
      get: operation({ id: `getWide${j}`, summary: `Wide ${j}`, tag: 'wide', response: ref(name) }),
    };
  }
  return result;
}

function generateSize(size: Size): Generated {
  return {
    input: contract({ title: 'wide-cascade', paths: paths(size), schemas: schemas(size), tags: ['wide'] }),
    migrations: [
      {
        migration: 'WIDE-1',
        tag: 'WIDE-1',
        title: 'Describe the status type better (cascades to every endpoint)',
        changes: [
          {
            file: 'types/Status.yaml',
            update: [{ path: '/description', value: 'Lifecycle status of a resource.' }],
            add: [{ path: '/title', value: 'Status' }],
          },
        ],
      },
    ],
    edits: [],
    expectedFiles: ['types/Status.yaml', 'schemas/Base0.yaml', 'schemas/Base0View0.yaml'],
    shape: {
      endpoints: size.endpoints,
      bases: size.bases,
      views: size.bases * size.viewsPerBase,
      reachedEndpoints: size.endpoints,
    },
  };
}

export const WIDE_CASCADE: Profile = {
  name: 'wide-cascade',
  stresses: 'cascade, version derivation, diff collapsing',
  generate: (scale) => generateSize(SIZES[scale]),
  history: 'branch',
  steps: ['init', 'migration-apply', 'check', 'fix-plan', 'bundle', 'diff', 'changelog', 'merge-file'],
  pending: [],
  sweep: {
    unit: 'endpoints',
    sizes: { smoke: [150, 300, 600], full: [250, 500, 1000, 2000, 3000] },
    generate: (n) => generateSize({ bases: Math.max(1, Math.round(n / 100)), viewsPerBase: 10, endpoints: n }),
  },
};
