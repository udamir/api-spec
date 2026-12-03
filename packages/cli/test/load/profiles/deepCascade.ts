/**
 * `deep-cascade`: a chain of 40 schemas (full scale), each referencing the next, each also the body of two endpoints.
 * The migration changes the last schema, so its cascade climbs the whole chain and writes a history entry per level.
 */
import type { Json } from '../../../src/util/index.ts';
import { allPaths, contract, objectSchema, type ResourceSpec } from '../openapi.ts';
import type { Generated, Profile, Scale } from '../profile.ts';
import { prng } from '../prng.ts';

const LENGTH: Record<Scale, number> = { smoke: 20, full: 40 };

function generateSize(length: number): Generated {
  const rng = prng('deep-cascade');
  const schemas: Record<string, Json> = {};
  for (let i = 0; i < length; i++)
    schemas[`Link${i}`] = objectSchema({
      rng,
      description: `Link ${i} of the chain.`,
      scalars: rng.between(3, 6),
      ...(i + 1 < length ? { refs: { next: `Link${i + 1}` } } : {}),
    });
  const specs: ResourceSpec[] = Array.from({ length }, (_, i) => ({
    segments: ['chain', `link${i}`],
    name: `Link${i}`,
    schema: `Link${i}`,
    tag: 'chain',
    operations: 2,
  }));
  const last = `schemas/Link${length - 1}.yaml`;
  return {
    input: contract({ title: 'deep-cascade', paths: allPaths(specs), schemas, tags: ['chain'] }),
    migrations: [
      {
        migration: 'DEEP-1',
        tag: 'DEEP-1',
        title: 'Add a note to the last link of the chain',
        changes: [
          {
            file: last,
            add: [{ path: '/properties/note', value: { type: 'string', description: 'Free text.', maxLength: 256 } }],
          },
        ],
      },
    ],
    edits: [],
    expectedFiles: ['schemas/Link0.yaml', last],
    shape: { endpoints: length * 2, chain: length },
  };
}

export const DEEP_CASCADE: Profile = {
  name: 'deep-cascade',
  stresses: 'cascade depth, history entries',
  generate: (scale) => generateSize(LENGTH[scale]),
  history: 'branch',
  steps: ['init', 'migration-apply', 'check', 'fix-plan', 'bundle', 'diff', 'changelog', 'merge-file'],
  pending: [],
  sweep: {
    unit: 'chain length',
    sizes: { smoke: [20, 40, 80], full: [40, 80, 160, 320, 640] },
    generate: generateSize,
  },
};
