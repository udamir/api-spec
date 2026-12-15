import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { loadEntityCatalog, loadEntityDecisions } from '../../src/init/entity-catalog.ts';
import { AspecError } from '../../src/util/index.ts';
import { tempDir } from '../support/tempDir.ts';

/** Writes the files (JSON is YAML) into a fresh directory and returns the path of the first one. */
async function files(contents: Record<string, unknown>): Promise<string> {
  const { path } = await tempDir();
  for (const [file, value] of Object.entries(contents)) {
    await mkdir(dirname(join(path, file)), { recursive: true });
    await writeFile(join(path, file), typeof value === 'string' ? value : JSON.stringify(value));
  }
  return join(path, Object.keys(contents)[0] ?? '');
}

async function failure(action: Promise<unknown>): Promise<unknown> {
  const error: unknown = await action.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  if (!(error instanceof AspecError)) throw new Error('expected AspecError, got ' + String(error));
  expect(error.condition).toBe('config');
  expect(error.seed).toMatchObject({ rule: 'IN-006', template: 'invalid-option' });
  return error.seed.actual;
}

describe('loadEntityDecisions', () => {
  const POINTER = '/requestBody/content/application~1json/schema';

  it('reads an entity name or an entity with aliases per operation and schema pointer', async () => {
    const file = await files({
      'decisions.yaml': {
        operations: {
          create: {
            [POINTER]: {
              entity: 'PricingEntity',
              aliases: { lps: 'lpPool', tags: { column: 'tagList', schema: 'TagList' } },
            },
          },
          read: { '/responses/200/content/application~1json/schema': 'PricingEntity' },
        },
      },
    });
    const decisions = await loadEntityDecisions(file);
    expect([...decisions.keys()]).toEqual(['create', 'read']);
    expect(decisions.get('create')?.get(POINTER)).toEqual({
      entity: 'PricingEntity',
      aliases: new Map([
        ['lps', { column: 'lpPool' }],
        ['tags', { column: 'tagList', name: 'TagList' }],
      ]),
    });
    expect(decisions.get('read')?.get('/responses/200/content/application~1json/schema')).toEqual({
      entity: 'PricingEntity',
      aliases: new Map(),
    });
  });

  it.each([
    ['a YAML value that is not an object', '- a\n- b\n', 'Expected a YAML object.'],
    ['a document without operations', { other: {} }, 'Expected an operations map.'],
    [
      'an operation that is not a map',
      { operations: { create: 'PricingEntity' } },
      'create: expected a map of schema pointers.',
    ],
    [
      'a position that is not a JSON Pointer',
      { operations: { create: { requestBody: 'PricingEntity' } } },
      'create: expected a JSON Pointer mapped to an entity.',
    ],
    [
      'a position without an entity',
      { operations: { create: { [POINTER]: { aliases: {} } } } },
      'create: expected a JSON Pointer mapped to an entity.',
    ],
    [
      'an alias without a column',
      { operations: { create: { [POINTER]: { entity: 'E', aliases: { lps: { schema: 'X' } } } } } },
      'lps: expected an entity column.',
    ],
    [
      'an alias that is neither a column nor a map',
      { operations: { create: { [POINTER]: { entity: 'E', aliases: { lps: 3 } } } } },
      'lps: expected an entity column.',
    ],
  ])('rejects %s', async (_, content, message) => {
    expect(await failure(loadEntityDecisions(await files({ 'decisions.yaml': content })))).toBe(message);
  });

  it('rejects a file it cannot read', async () => {
    const file = await files({ 'other.yaml': {} });
    expect(await failure(loadEntityDecisions(join(dirname(file), 'missing.yaml')))).toBe(
      'Cannot read the entity configuration file.',
    );
  });
});

describe('loadEntityCatalog', () => {
  it('loads entities and their local dependencies once each, rewriting references to component names', async () => {
    const catalog = await files({
      'catalog.yaml': {
        entities: {
          PricingProfileEntity: { $ref: './rows/pricing.yaml#/v2.1' },
          'lp-pool': { $ref: './rows/pool.yaml#/v1.0' },
        },
      },
      'rows/pricing.yaml': {
        'v2.1': {
          type: 'object',
          properties: {
            price: { $ref: '../types/money.yaml#/v1.0' },
            pool: { $ref: './pool.yaml#/v1.0' },
            parent: { $ref: './pricing.yaml#/v2.1' },
          },
        },
      },
      'rows/pool.yaml': { 'v1.0': { type: 'array', items: { $ref: '../types/money.yaml#/v1.0' } } },
      'types/money.yaml': { 'v1.0': { type: 'number' } },
    });
    const { schemas, entities } = await loadEntityCatalog(catalog);
    expect([...entities]).toEqual(['PricingProfileEntity', 'LpPoolEntity']);
    expect(schemas).toEqual({
      PricingProfileEntity: {
        type: 'object',
        properties: {
          price: { $ref: '#/components/schemas/Money' },
          pool: { $ref: '#/components/schemas/LpPoolEntity' },
          parent: { $ref: '#/components/schemas/PricingProfileEntity' },
        },
      },
      LpPoolEntity: { type: 'array', items: { $ref: '#/components/schemas/Money' } },
      Money: { type: 'number' },
    });
  });

  it.each([
    ['a document without entities', { 'catalog.yaml': { schemas: {} } }, 'Expected an entities map.'],
    [
      'an entry that is not a reference',
      { 'catalog.yaml': { entities: { A: './a.yaml' } } },
      'A: expected a reference.',
    ],
    [
      'an entry without $ref',
      { 'catalog.yaml': { entities: { A: { file: './a.yaml' } } } },
      'A: expected a reference.',
    ],
    [
      'a reference outside the catalog folder',
      { 'catalog.yaml': { entities: { A: { $ref: '../a.yaml#/v1.0' } } } },
      'Expected a local reference to a whole schema version: ../a.yaml#/v1.0',
    ],
    [
      'a reference without a version',
      { 'catalog.yaml': { entities: { A: { $ref: './a.yaml' } } } },
      'Expected a local reference to a whole schema version: ./a.yaml',
    ],
    [
      'a reference into a version',
      { 'catalog.yaml': { entities: { A: { $ref: './a.yaml#/v1.0/properties' } } } },
      'Expected a local reference to a whole schema version: ./a.yaml#/v1.0/properties',
    ],
    [
      'a file with several versions',
      { 'catalog.yaml': { entities: { A: { $ref: './a.yaml#/v1.0' } } }, 'a.yaml': { 'v1.0': {}, 'v1.1': {} } },
      'The catalog reference must name the current schema version: a.yaml',
    ],
    [
      'a version the file does not have',
      { 'catalog.yaml': { entities: { A: { $ref: './a.yaml#/v1.0' } } }, 'a.yaml': { 'v2.0': {} } },
      'The catalog reference must name the current schema version: a.yaml',
    ],
    [
      'one file under two versions',
      { 'catalog.yaml': { entities: { A: { $ref: './a.yaml#/v1.0' }, B: { $ref: './a.yaml#/v2.0' } } } },
      'Conflicting catalog entries for a.yaml',
    ],
    [
      'one file under two names',
      { 'catalog.yaml': { entities: { A: { $ref: './a.yaml#/v1.0' }, B: { $ref: './a.yaml#/v1.0' } } } },
      'Conflicting catalog entries for a.yaml',
    ],
    [
      'two files under one name, ignoring ASCII case',
      {
        'catalog.yaml': { entities: { Money: { $ref: './a.yaml#/v1.0' } } },
        'a.yaml': { 'v1.0': { $ref: './money.yaml#/v1.0' } },
        'money.yaml': { 'v1.0': { type: 'number' } },
      },
      'Duplicate catalog schema name: Money',
    ],
  ])('rejects %s', async (_, contents, message) => {
    expect(await failure(loadEntityCatalog(await files(contents)))).toBe(message);
  });
});
