import fc from 'fast-check';
import { describe, expect, it } from 'vite-plus/test';
import { jsonArbitrary } from '../support/json.ts';
import { deepEqual, deepEqualOrdered, isJsonObject, type Json } from '../../src/util/index.ts';
import { GENERATED_HEADER, parseYaml } from '../../src/yaml/index.ts';
import {
  compareObjectKeys,
  compareSetElements,
  compareVersionKeys,
  editCanonical,
  isGeneratedKind,
  order,
  orderPlan,
  writeCanonical,
  type RootKind,
} from '../../src/normalize/index.ts';

const keys = (value: Json): string[] => Object.keys(value ?? {});

describe('comparators', () => {
  it('order version keys numerically before other keys', () => {
    expect(['v1.10', 'migrations', 'v1.2', 'v2.0', 'a'].sort(compareVersionKeys)).toEqual([
      'v1.2',
      'v1.10',
      'v2.0',
      'a',
      'migrations',
    ]);
  });

  it('order object keys: markers, fixed fields, others, extensions', () => {
    const sorted = ['x-z', 'responses', 'zeta', 'x-aspec-versions', 'summary', 'alpha', 'x-aspec-endpoint'].sort(
      (a, b) => compareObjectKeys('Endpoint', a, b),
    );
    expect(sorted).toEqual(['x-aspec-endpoint', 'x-aspec-versions', 'summary', 'responses', 'alpha', 'zeta', 'x-z']);
    expect(['migrations', 'v1.1', 'x', 'v1.0'].sort((a, b) => compareObjectKeys('SchemaModel', a, b))).toEqual([
      'v1.0',
      'v1.1',
      'migrations',
      'x',
    ]);
  });

  it('order sets by canonical JSON with null last', () => {
    expect(['null', 'string', 'integer'].sort(compareSetElements)).toEqual(['integer', 'string', 'null']);
    expect(['b', 'null', 'a', 'null'].sort(compareSetElements)).toEqual(['a', 'b', 'null', 'null']);
  });
});

describe('order', () => {
  it('orders an endpoint canonically', () => {
    const endpoint = {
      responses: {
        '400': { content: {}, 'x-aspec-response': 'Err' },
        '200': { content: { 'b/json': {}, 'a/json': {} }, description: 'ok' },
      },
      summary: 'Update',
      'x-aspec-versions': { 'v1.10': 'B', 'v1.2': 'A', 'v1.0': 'BASELINE' },
      'x-aspec-endpoint': 'PUT /x',
      parameters: [
        { schema: { type: 'string' }, in: 'path', name: 'b' },
        { name: 'a', in: 'query' },
      ],
    };
    const ordered = order(endpoint, 'endpoint');
    expect(keys(ordered)).toEqual(['x-aspec-endpoint', 'x-aspec-versions', 'summary', 'parameters', 'responses']);
    expect(ordered).toMatchObject({ parameters: [{ name: 'b' }, { name: 'a' }] });
    const text = writeCanonical(endpoint, 'endpoint');
    expect(
      text.startsWith(
        `${GENERATED_HEADER}\nx-aspec-endpoint: PUT /x\nx-aspec-versions:\n  v1.0: BASELINE\n  v1.2: A\n  v1.10: B\n`,
      ),
    ).toBe(true);
    expect(text).toContain(
      "responses:\n  '200':\n    description: ok\n    content:\n      a/json: {}\n      b/json: {}\n  '400':\n    x-aspec-response: Err\n",
    );
    expect(text).toContain('  - name: b\n    in: path\n    schema:\n      type: string\n');
  });

  it('keeps properties, enums and data in authored order and sorts sets', () => {
    const schema = {
      properties: { z: { type: 'string' }, a: { description: 'd', type: ['null', 'string'] } },
      required: ['z', 'a'],
      enum: ['b', 'a'],
      default: { z: 1, a: 2 },
      type: 'object',
      'x-aspec-schema': 'Thing',
    };
    const ordered = order(schema, 'schema');
    expect(keys(ordered)).toEqual(['x-aspec-schema', 'type', 'default', 'enum', 'required', 'properties']);
    expect(ordered).toMatchObject({
      required: ['a', 'z'],
      enum: ['b', 'a'],
      properties: { a: { type: ['string', 'null'] } },
    });
    const object = isJsonObject(ordered) ? ordered : {};
    expect(keys(object['properties'] ?? null)).toEqual(['z', 'a']);
    expect(keys(object['default'] ?? null)).toEqual(['z', 'a']);
  });

  it('orders model files: version before migrations, history entries in version order', () => {
    const model = {
      migrations: {
        'v1.1': { add: [{ value: { b: 1, a: 2 }, path: '/p' }], file: 'f', tag: 'T' },
        'v1.0': { note: 'import', tag: 'BASELINE' },
      },
      'v1.1': { type: 'object' },
    };
    const text = writeCanonical(model, 'schema-model');
    expect(text).toBe(
      `${GENERATED_HEADER}\nv1.1:\n  type: object\nmigrations:\n  v1.0:\n    tag: BASELINE\n    note: import\n  v1.1:\n    tag: T\n    file: f\n    add:\n      - path: /p\n        value:\n          b: 1\n          a: 2\n`,
    );
  });

  it('orders migrations, manifests and the inventory without a header', () => {
    expect(
      writeCanonical({ changes: [{ add: [], file: 'a' }], title: 't', tag: 'T', migration: 'T' }, 'migration'),
    ).toBe('migration: T\ntag: T\ntitle: t\nchanges:\n  - file: a\n    add: []\n');
    expect(writeCanonical({ sharing: 'shared', format: 1, lint: { z: 1, a: 2 } }, 'manifest')).toBe(
      'format: 1\nsharing: shared\nlint:\n  z: 1\n  a: 2\n',
    );
    expect(
      writeCanonical({ migrations: [{ $ref: './migrations/B.yaml' }, { $ref: './migrations/A.yaml' }] }, 'inventory'),
    ).toBe(`${GENERATED_HEADER}\nmigrations:\n  - $ref: ./migrations/B.yaml\n  - $ref: ./migrations/A.yaml\n`);
    expect(writeCanonical({ b: 1, a: 2 }, 'plain')).toBe('b: 1\na: 2\n');
  });

  it('orders openapi.yaml with the root index and examples files', () => {
    const root = {
      paths: { '/b': { post: { $ref: 'b.yaml' }, get: { $ref: 'b2.yaml' } }, '/a': {} },
      info: { version: '1', title: 't' },
      openapi: '3.1.0',
    };
    expect(keys(order(root, 'openapi'))).toEqual(['openapi', 'info', 'paths']);
    expect(order(root, 'openapi')).toMatchObject({ paths: { '/b': { get: {}, post: {} } } });
    const examples = { z: { NotFound: { value: 1, summary: 's' } }, a: { R: { name: 'x', id: 1 } } };
    const ordered = order(examples, 'endpoint-examples');
    expect(keys(ordered)).toEqual(['a', 'z']);
    expect(JSON.stringify(ordered)).toBe('{"a":{"R":{"name":"x","id":1}},"z":{"NotFound":{"summary":"s","value":1}}}');
  });

  it('is idempotent and keeps the value for every kind', () => {
    const kinds: RootKind[] = [
      'openapi',
      'endpoint',
      'schema-model',
      'example-model',
      'security-scheme',
      'endpoint-examples',
      'schema',
      'migration',
      'inventory',
      'manifest',
      'plain',
    ];
    fc.assert(
      fc.property(jsonArbitrary(), fc.constantFrom(...kinds), (value, kind) => {
        const once = order(value, kind);
        expect(deepEqualOrdered(order(once, kind), once)).toBe(true);
        expect(deepEqual(once, value) || hasSet(value)).toBe(true);
        const text = writeCanonical(value, kind);
        expect(writeCanonical(parseYaml(text).value, kind)).toBe(text);
      }),
      { numRuns: 300 },
    );
  });
});

/** Values whose arrays may be sorted as sets (so plain equality does not hold). */
function hasSet(value: Json): boolean {
  return JSON.stringify(value).includes('[');
}

describe('orderPlan and editCanonical', () => {
  it('plans the key order of every ordered map', () => {
    const plan = orderPlan(
      { title: 't', migration: 'M', changes: [{ add: [], file: 'f' }], z: { b: 1, a: 1 } },
      'migration',
    );
    expect(plan.get('')).toEqual(['migration', 'title', 'changes', 'z']);
    expect(plan.get('/changes/0')).toEqual(['file', 'add']);
    expect(plan.has('/z')).toBe(false);
    const schemaPlan = orderPlan({ properties: { z: {}, a: {} }, type: 'object' }, 'schema');
    expect(schemaPlan.get('')).toEqual(['type', 'properties']);
    expect(schemaPlan.get('/properties')).toEqual(['z', 'a']);
  });

  it('edits a migration keeping comments and canonical order', () => {
    const text = '# header comment\ntitle: t # why\nmigration: M\n';
    const result = editCanonical(text, [{ op: 'set', pointer: '/tag', value: 'M' }], 'migration');
    expect(result).toEqual({ ok: true, text: '# header comment\nmigration: M\ntag: M\ntitle: t # why\n' });
  });

  it('knows which kinds are generated', () => {
    expect(isGeneratedKind('endpoint')).toBe(true);
    expect(isGeneratedKind('migration')).toBe(false);
    expect(isGeneratedKind('manifest')).toBe(false);
  });
});
