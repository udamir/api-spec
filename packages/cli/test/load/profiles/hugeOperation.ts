/**
 * `huge-operation`: one endpoint whose request and response schemas are nested twelve levels deep with 2,000
 * properties each (full scale), together about 48,000 lines in the endpoint file. Each schema has one user, so shared
 * mode inlines both into the endpoint file: the largest file of every profile, and the merge driver's target.
 */
import type { Json, JsonObject } from '../../../src/util/index.ts';
import { contract, operation, ref } from '../openapi.ts';
import type { Generated, Profile, Scale } from '../profile.ts';
import { prng, type Prng } from '../prng.ts';

interface Size {
  /** Nesting levels of objects */
  readonly depth: number;
  /** Properties per schema (scalar and object properties together) */
  readonly properties: number;
  /** Levels whose objects have two object children (then one) */
  readonly fanout: number;
}

const SIZES: Record<Scale, Size> = {
  smoke: { depth: 12, properties: 300, fanout: 2 },
  full: { depth: 12, properties: 2000, fanout: 4 },
};

const SCALAR_KINDS: readonly ((rng: Prng) => JsonObject)[] = [
  (rng) => ({ type: 'string', maxLength: rng.pick([32, 64, 256]), examples: [rng.word(6), rng.word(8), rng.word(4)] }),
  (rng) => ({ type: 'integer', minimum: 0, maximum: 100_000, examples: [rng.int(1000), rng.int(1000), rng.int(1000)] }),
  (rng) => ({
    type: 'string',
    format: 'date-time',
    examples: ['2026-01-01T00:00:00Z', `2026-0${rng.between(1, 9)}-15T12:00:00Z`, '2026-12-31T23:59:59Z'],
  }),
  () => ({ type: 'boolean', examples: [true, false, true] }),
];

function scalar(rng: Prng, name: string): JsonObject {
  return {
    title: `Field ${name}`,
    description: `Field ${name} of the document.\nSecond line of the description of ${name}.\nThird line.`,
    ...rng.pick(SCALAR_KINDS)(rng),
  };
}

/** Object counts per level: doubling for `fanout` levels, then constant. */
function levelCounts(size: Size): number[] {
  return Array.from({ length: size.depth }, (_, level) => 2 ** Math.min(level, size.fanout));
}

interface Builder {
  readonly rng: Prng;
  readonly size: Size;
  /** Scalars still to place, objects still to build (including this one) */
  scalars: number;
  objects: number;
  next: number;
}

function node(builder: Builder, level: number, path: string): JsonObject {
  const share = Math.ceil(builder.scalars / builder.objects);
  builder.scalars -= share;
  builder.objects -= 1;
  const properties: Record<string, Json> = {};
  for (let i = 0; i < share; i++) {
    const name = `f${builder.next++}`;
    properties[name] = scalar(builder.rng, `${path}.${name}`);
  }
  const counts = levelCounts(builder.size);
  const children = level + 1 < builder.size.depth ? (counts[level + 1] ?? 1) / (counts[level] ?? 1) : 0;
  for (let c = 0; c < children; c++) properties[`n${level}x${c}`] = node(builder, level + 1, `${path}.n${level}x${c}`);
  const names = Object.keys(properties);
  return {
    type: 'object',
    description: `Level ${level} object at ${path}.`,
    required: names.filter((_, i) => i % 3 === 0),
    properties,
  };
}

/** A nested schema with `size.properties` properties over `size.depth` levels. */
export function hugeSchema(seed: string, size: Size): JsonObject {
  const objects = levelCounts(size).reduce((sum, count) => sum + count, 0);
  const builder: Builder = { rng: prng(seed), size, scalars: size.properties - (objects - 1), objects, next: 0 };
  return node(builder, 0, '$');
}

function generateSize(size: Size): Generated {
  const schemas = { HugeRequest: hugeSchema('huge-request', size), HugeResponse: hugeSchema('huge-response', size) };
  const paths = {
    '/api/v1/huge/documents': {
      post: operation({
        id: 'createHugeDocument',
        summary: 'Create a huge document',
        tag: 'huge',
        status: '201',
        request: ref('HugeRequest'),
        response: ref('HugeResponse'),
      }),
    },
  };
  return {
    input: contract({ title: 'huge-operation', paths, schemas, tags: ['huge'] }),
    migrations: [
      {
        migration: 'HUGE-1',
        tag: 'HUGE-1',
        title: 'Rename the huge operation',
        changes: [
          {
            file: 'api/huge/documents/createHugeDocument.yaml',
            update: [{ path: '/summary', value: 'Create a huge document (HUGE-1)' }],
          },
        ],
      },
    ],
    edits: [],
    expectedFiles: ['api/huge/documents/createHugeDocument.yaml'],
    shape: { endpoints: 1, depth: size.depth, propertiesPerSchema: size.properties },
  };
}

export const HUGE_OPERATION: Profile = {
  name: 'huge-operation',
  stresses: 'parse, serializer, effective model, merge driver on one file',
  generate: (scale) => generateSize(SIZES[scale]),
  history: 'branch',
  steps: ['init', 'migration-apply', 'check', 'fix-plan', 'bundle', 'diff', 'migration-capture', 'merge-file'],
  pending: [],
  sweep: {
    unit: 'properties',
    sizes: { smoke: [250, 500, 1000], full: [250, 500, 1000, 2000, 4000] },
    generate: (n) => generateSize({ depth: 12, properties: n, fanout: 4 }),
  },
};
