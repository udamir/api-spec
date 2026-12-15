import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vite-plus/test';
import { runInit } from '../../src/init/index.ts';
import { initOptions } from '../support/initOptions.ts';
import { tempDir } from '../support/tempDir.ts';
import { getAtPointer, isJsonObject, type Json } from '../../src/util/index.ts';
import { parseYaml } from '../../src/yaml/index.ts';

const columns = {
  name: { type: 'string', maxLength: 64 },
  mode: { type: 'string', enum: ['FAILOVER', 'EXCHANGE'] },
  lpPool: { type: 'array', items: { type: 'integer' } },
};

/** The row as the catalog supplies it, with its columns in the given order around `id`. */
const rowOf = (properties: object) => ({
  'v2.1': { type: 'object', additionalProperties: false, 'x-postgresql-table': 'pricing_profile', properties },
});

// the payload's leading fields lead the row too, so a common base of them keeps the row order
const row = rowOf({ ...columns, id: { type: 'integer' } });

function request(example: string) {
  return {
    content: {
      'application/json': {
        schema: {
          type: 'object',
          required: ['name', 'mode', 'lps'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 64, examples: [example] },
            mode: { type: 'string', enum: ['EXCHANGE', 'FAILOVER'] },
            lps: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'integer', minimum: 1 } },
          },
        },
      },
    },
  };
}

function operation(operationId: string, example: string) {
  return {
    operationId,
    requestBody: request(example),
    responses: {
      '201': {
        description: 'Created',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['id'],
              properties: { id: { type: 'integer', minimum: 1 } },
            },
          },
        },
      },
    },
  };
}

/** The member names of the object at a pointer, in order. */
function keysAt(value: Json, pointer: string): string[] {
  const found = getAtPointer(value, pointer);
  return isJsonObject(found) ? Object.keys(found) : [];
}

const input = (paths: object) => ({ openapi: '3.1.0', info: { title: 'Pricing', version: '1' }, paths });

it('keeps entity rows flat, shares equivalent writes by operation and retains annotation differences', async () => {
  const { path } = await tempDir();
  const write = async (file: string, value: object) => writeFile(join(path, file), JSON.stringify(value));
  await write('entity.yaml', row);
  await write('catalog.yaml', { entities: { PricingProfileEntity: { $ref: './entity.yaml#/v2.1' } } });
  const pointer = '/requestBody/content/application~1json/schema';
  const decision = { entity: 'PricingProfileEntity', aliases: { lps: { column: 'lpPool', schema: 'LpIdList' } } };
  await write('decisions.yaml', { operations: { create: { [pointer]: decision }, update: { [pointer]: decision } } });
  await write(
    'source.yaml',
    input({
      '/pricing': { post: operation('create', 'Create example') },
      '/pricing/update': { put: operation('update', 'Update example') },
    }),
  );
  const result = await runInit(
    initOptions(path, {
      input: 'source.yaml',
      mode: 'shared',
      entityCatalog: 'catalog.yaml',
      inferDecisions: 'decisions.yaml',
    }),
  );
  expect(result.data['gate']).toEqual({ equal: true, differences: 0 });
  const read = async (file: string) => parseYaml(await readFile(join(path, file), 'utf8')).value;
  expect(await readdir(join(path, 'schemas'))).toEqual(
    expect.arrayContaining([
      'LpIdList.yaml',
      'PricingProfileCommon.yaml',
      'PricingProfileEntity.yaml',
      'PricingProfileWrite.yaml',
    ]),
  );
  const view = await read('schemas/PricingProfileWrite.yaml');
  // the write view lists its own fields in order before the base it inherits
  expect(keysAt(view, '/v1.0')).toEqual(['required', 'properties', 'allOf']);
  expect(keysAt(view, '/v1.0/properties')).toEqual(['name', 'mode', 'lps']);
  expect(getAtPointer(view, '/v1.0/allOf/0/$ref')).toBe('./PricingProfileCommon.yaml#/v1.0');
  expect(getAtPointer(view, '/v1.0/properties/lps/$ref')).toBe('./LpIdList.yaml#/v1.0');
  expect(getAtPointer(await read('schemas/PricingProfileEntity.yaml'), '/v1.0/allOf/0/$ref')).toBe(
    './PricingProfileCommon.yaml#/v1.0',
  );
  const create = await read('api/pricing/create.yaml');
  const update = await read('api/pricing/update/update.yaml');
  for (const [endpoint, example] of [
    [create, 'Create example'],
    [update, 'Update example'],
  ] as const) {
    expect(getAtPointer(endpoint, pointer + '/$ref')).toMatch(/PricingProfileWrite.yaml#\/v1\.0$/);
    expect(getAtPointer(endpoint, pointer + '/properties/name/examples')).toEqual([example]);
  }
  const created = '/responses/201/content/application~1json/schema/$ref';
  const ref = getAtPointer(create, created);
  expect(ref).toMatch(/IdResponseView.yaml#\/v1\.0$/);
  expect(getAtPointer(update, created)).toMatch(/IdResponseView.yaml#\/v1\.0$/);
  expect(getAtPointer(await read('schemas/IdResponseView.yaml'), '/v1.0/required')).toEqual(['id']);
  expect(keysAt(await read('schemas/PricingProfileEntity.yaml'), '/v1.0/properties')).toEqual([
    'name',
    'mode',
    'lpPool',
    'id',
  ]);
});

it('makes a common base when the row leads with a field the payloads lack, keeping every order', async () => {
  const { path } = await tempDir();
  const write = async (file: string, value: object) => writeFile(join(path, file), JSON.stringify(value));
  await write('entity.yaml', rowOf({ id: { type: 'integer' }, ...columns }));
  await write('catalog.yaml', { entities: { PricingProfileEntity: { $ref: './entity.yaml#/v2.1' } } });
  const pointer = '/requestBody/content/application~1json/schema';
  const decision = { entity: 'PricingProfileEntity' };
  await write('decisions.yaml', { operations: { create: { [pointer]: decision }, update: { [pointer]: decision } } });
  await write(
    'source.yaml',
    input({
      '/pricing': { post: operation('create', 'Create example') },
      '/pricing/update': { put: operation('update', 'Update example') },
    }),
  );
  const result = await runInit(
    initOptions(path, {
      input: 'source.yaml',
      mode: 'shared',
      entityCatalog: 'catalog.yaml',
      inferDecisions: 'decisions.yaml',
    }),
  );
  expect(result.data['gate']).toEqual({ equal: true, differences: 0 });
  const read = async (file: string) => parseYaml(await readFile(join(path, file), 'utf8')).value;
  const common = await read('schemas/PricingProfileCommon.yaml');
  expect(keysAt(common, '/v1.0/properties')).toEqual(['name', 'mode']);
  const entity = await read('schemas/PricingProfileEntity.yaml');
  expect(getAtPointer(entity, '/v1.0/allOf/0/$ref')).toBe('./PricingProfileCommon.yaml#/v1.0');
  // the row keeps `id` first: every field is listed in its order, an inherited one only holds its place
  expect(keysAt(entity, '/v1.0/properties')).toEqual(['id', 'name', 'mode', 'lpPool']);
  expect(getAtPointer(entity, '/v1.0/properties/name')).toEqual({});
  const view = await read('schemas/PricingProfileWrite.yaml');
  expect(keysAt(view, '/v1.0/properties')).toEqual(['name', 'mode', 'lps']);
  expect(getAtPointer(view, '/v1.0/properties/name')).toEqual({ minLength: 1 });
  expect(getAtPointer(view, '/v1.0/allOf/0/$ref')).toBe('./PricingProfileCommon.yaml#/v1.0');
});

it('leaves a one-operation projection inline with a version-only entity reference', async () => {
  const { path } = await tempDir();
  const write = async (file: string, value: object) => writeFile(join(path, file), JSON.stringify(value));
  await write('entity.yaml', {
    'v1.0': { type: 'object', properties: { name: { type: 'string', maxLength: 64 }, mode: { type: 'string' } } },
  });
  await write('catalog.yaml', { entities: { PricingEntity: { $ref: './entity.yaml#/v1.0' } } });
  await write('source.yaml', input({ '/pricing': { post: operation('create', 'Example') } }));
  const result = await runInit(
    initOptions(path, {
      input: 'source.yaml',
      mode: 'shared',
      entityCatalog: 'catalog.yaml',
      infer: true,
    }),
  );
  expect(result.data['gate']).toEqual({ equal: true, differences: 0 });
  const files = await readdir(join(path, 'schemas'));
  expect(files).toEqual(['PricingEntity.yaml']);
  const create = parseYaml(await readFile(join(path, 'api/pricing/create.yaml'), 'utf8')).value;
  expect(getAtPointer(create, '/requestBody/content/application~1json/schema')).toMatchObject({
    $ref: '../../schemas/PricingEntity.yaml#/v1.0',
    properties: { name: { minLength: 1 } },
  });
});
