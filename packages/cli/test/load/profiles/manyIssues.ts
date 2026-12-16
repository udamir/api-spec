/**
 * `many-issues`: 3,000 endpoints (full scale) that carry about 21,000 lint and RV findings, seven per endpoint: no
 * security requirement (OA-007), no summary (OA-011), no 4xx response (OA-012), an `Authorization` header parameter
 * (IS-011), three required properties that are not defined (SC-004), and, planted after init in every tenth endpoint
 * file, a model reference without its version fragment (RV-001). The undefined properties are named after the endpoint,
 * so no two response bodies are alike: identical ones would become one shared view that holds the model inline.
 */
import type { Json } from '../../../src/util/index.ts';
import { contract, objectSchema, ref } from '../openapi.ts';
import type { Generated, Profile, Scale, TreeEdit } from '../profile.ts';
import { prng } from '../prng.ts';

interface Size {
  readonly endpoints: number;
  readonly things: number;
}

const SIZES: Record<Scale, Size> = {
  smoke: { endpoints: 150, things: 15 },
  full: { endpoints: 3000, things: 300 },
};

const AUTHORIZATION: Json = {
  name: 'Authorization',
  in: 'header',
  description: 'Credentials.',
  schema: { type: 'string' },
};

/** An operation with every planted problem; its body, unique to the operation, references `Thing<k>`. */
function badOperation(j: number, thing: string): Json {
  return {
    operationId: `getIssue${j}`,
    parameters: [AUTHORIZATION],
    responses: {
      '200': {
        description: 'Success.',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['id', `ghostA${j}`, `ghostB${j}`, `ghostC${j}`],
              properties: { id: { type: 'string' }, thing: ref(thing) },
            },
          },
        },
      },
    },
  };
}

export function issueFile(j: number): string {
  return `api/issues/g${j % 30}/i${j}/getIssue${j}.yaml`;
}

function generateSize(size: Size): Generated {
  const rng = prng('many-issues');
  const schemas: Record<string, Json> = {};
  for (let k = 0; k < size.things; k++)
    schemas[`Thing${k}`] = objectSchema({ rng, description: `Thing ${k}.`, scalars: rng.between(3, 6) });
  const paths: Record<string, Json> = {};
  for (let j = 0; j < size.endpoints; j++)
    paths[`/api/v1/issues/g${j % 30}/i${j}`] = { get: badOperation(j, `Thing${j % size.things}`) };
  const edits: TreeEdit[] = [];
  for (let j = 0; j < size.endpoints; j += 10)
    edits.push({
      file: issueFile(j),
      find: `Thing${j % size.things}.yaml#/v1.0`,
      replace: `Thing${j % size.things}.yaml`,
    });
  return {
    input: contract({ title: 'many-issues', paths, schemas, tags: [], unsecured: true }),
    migrations: [],
    edits,
    expectedFiles: edits.map((edit) => edit.file),
    shape: { endpoints: size.endpoints, schemas: size.things + 1, plantedPerEndpoint: 7, rvEdits: edits.length },
  };
}

export const MANY_ISSUES: Profile = {
  name: 'many-issues',
  stresses: 'check, report renderers (md, sarif), fix --plan',
  generate: (scale) => generateSize(SIZES[scale]),
  steps: ['init', 'check', 'check-md', 'check-sarif', 'fix-plan', 'bundle', 'merge-file'],
  exits: { check: 1, 'check-md': 1, 'check-sarif': 1, 'fix-plan': 1, bundle: 1 },
  pending: [],
  sweep: {
    unit: 'endpoints',
    sizes: { smoke: [150, 300, 600], full: [375, 750, 1500, 3000] },
    generate: (n) => generateSize({ endpoints: n, things: Math.max(1, Math.round(n / 10)) }),
  },
};
