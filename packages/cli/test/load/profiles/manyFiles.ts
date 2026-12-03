/**
 * `many-files`: about 20,000 tree files at full scale: endpoints in folders five levels deep, many small object schemas,
 * many small enum types and views (a `schemas/` file whose content is a `$ref` to another schema with narrowing
 * siblings). Every schema and view has two or more users, so shared mode keeps each one a file.
 */
import type { Json } from '../../../src/util/index.ts';
import { contract, enumSchema, objectSchema, operation, ref } from '../openapi.ts';
import type { Generated, Profile, Scale } from '../profile.ts';
import { prng } from '../prng.ts';

interface Size {
  readonly endpoints: number;
  readonly schemas: number;
  readonly types: number;
  readonly views: number;
}

const SIZES: Record<Scale, Size> = {
  smoke: { endpoints: 300, schemas: 250, types: 400, views: 50 },
  full: { endpoints: 6000, schemas: 5000, types: 8000, views: 1000 },
};

/** Folders of endpoint `j`: four levels of fan-out (8, 8, 8, 16) and a leaf folder. */
export function deepSegments(j: number): string[] {
  return [`a${j % 8}`, `b${(j >> 3) % 8}`, `c${(j >> 6) % 8}`, `d${(j >> 9) % 16}`, `ep${j}`];
}

function schemas(size: Size): Record<string, Json> {
  const rng = prng('many-files');
  const result: Record<string, Json> = {};
  for (let t = 0; t < size.types; t++) result[`Code${t}`] = enumSchema(`CODE${t}`, 3);
  const extra = size.types - size.schemas;
  for (let i = 0; i < size.schemas; i++) {
    const refs: Record<string, string> = { code: `Code${i}` };
    if (i < extra) refs['altCode'] = `Code${size.schemas + i}`;
    result[`Item${i}`] = objectSchema({ rng, description: `Item ${i}.`, scalars: rng.between(2, 4), refs });
  }
  for (let v = 0; v < size.views; v++)
    result[`Item${v}Summary`] = { $ref: `#/components/schemas/Item${v}`, description: `Summary of item ${v}.` };
  return result;
}

function paths(size: Size): Record<string, Json> {
  const result: Record<string, Json> = {};
  for (let j = 0; j < size.endpoints; j++) {
    const properties: Record<string, Json> = {
      main: ref(`Item${j % size.schemas}`),
      other: ref(`Item${(j * 7 + 1) % size.schemas}`),
    };
    if (j < size.views * 2) properties['summary'] = ref(`Item${j % size.views}Summary`);
    result[`/api/v1/${deepSegments(j).join('/')}`] = {
      get: operation({
        id: `getEp${j}`,
        summary: `Endpoint ${j}`,
        tag: 'files',
        response: { type: 'object', properties },
      }),
    };
  }
  return result;
}

function generateSize(size: Size): Generated {
  return {
    input: contract({ title: 'many-files', paths: paths(size), schemas: schemas(size), tags: ['files'] }),
    migrations: [],
    edits: [],
    expectedFiles: ['types/Code0.yaml', 'schemas/Item0.yaml', 'schemas/Item0Summary.yaml'],
    shape: {
      endpoints: size.endpoints,
      schemas: size.schemas,
      types: size.types,
      views: size.views,
      treeFiles: size.endpoints + size.schemas + size.types + size.views,
    },
  };
}

export const MANY_FILES: Profile = {
  name: 'many-files',
  stresses: 'tree load, store, graph',
  generate: (scale) => generateSize(SIZES[scale]),
  history: 'branch',
  steps: ['init', 'check', 'fix-plan', 'bundle', 'migration-capture', 'merge-file'],
  pending: [],
  sweep: {
    unit: 'tree files',
    sizes: { smoke: [1000, 2000, 4000], full: [2500, 5000, 10000, 20000] },
    generate: (n) =>
      generateSize({
        endpoints: Math.round(n * 0.3),
        schemas: Math.round(n * 0.25),
        types: Math.round(n * 0.4),
        views: Math.round(n * 0.05),
      }),
  },
};
