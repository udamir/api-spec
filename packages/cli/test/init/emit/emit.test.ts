import { describe, expect, it } from 'vite-plus/test';
import type { JsonObject } from '../../../src/util/index.ts';
import type { PlacementKind } from '../../../src/init/plan/placement.ts';
import { emitEndpoint, type EndpointState } from '../../../src/init/emit/endpoint.ts';
import { exampleSlot, sharedExample } from '../../../src/init/emit/examples.ts';
import { SchemaEmitter, mergeable } from '../../../src/init/emit/schemas.ts';
import { emitTree } from '../../../src/init/emit/tree.ts';

function emitter(schemas: JsonObject, kinds: Record<string, PlacementKind>): SchemaEmitter {
  return new SchemaEmitter({ schemas, kinds: new Map(Object.entries(kinds)), mode: 'isolated' });
}

function state(
  schemas: JsonObject,
  kinds: Record<string, PlacementKind>,
  extract: EndpointState['extract'],
): EndpointState {
  return {
    emitter: emitter(schemas, kinds),
    sharedExamples: new Map(),
    extract,
    taken: new Set(['getaparamparam']),
    changes: [],
  };
}

describe('mergeable siblings', () => {
  it('merges siblings that are absent or equal in the target, never structural or $ keywords', () => {
    expect(mergeable({ maxLength: 3, 'x-a': 1, $comment: 'c' }, { type: 'string' })).toBe(true);
    expect(mergeable({ type: 'string' }, { type: 'string' })).toBe(true);
    expect(mergeable({ type: 'integer' }, { type: 'string' })).toBe(false);
    expect(mergeable({ properties: {} }, { type: 'object' })).toBe(false);
    expect(mergeable({ $id: 'x' }, { type: 'object' })).toBe(false);
    expect(mergeable({}, { $ref: '#/x' })).toBe(false);
    expect(mergeable({}, true)).toBe(false);
  });
});

describe('SchemaEmitter', () => {
  it('places references: files, inline copies, derived types, self references and mappings', () => {
    const schemas: JsonObject = {
      T: { type: 'string', maxLength: 9 },
      I: { type: 'object' },
      F: false,
      N: { properties: { next: { $ref: '#/components/schemas/N' } } },
      P: {
        oneOf: [{ $ref: '#/components/schemas/N' }],
        discriminator: { propertyName: 'k', mapping: { n: '#/components/schemas/N', x: 'x.yaml' } },
      },
    };
    const kinds: Record<string, PlacementKind> = {
      T: 'type',
      I: 'inline',
      F: 'inline',
      N: 'per-endpoint',
      P: 'inline',
    };
    const emit = emitter(schemas, kinds);
    const scope = { from: 'api/a/getA.yaml', endpoint: 'getA', chain: [], at: '' };
    expect(emit.schema({ $ref: '#/components/schemas/T', minLength: 3 }, scope)).toEqual({
      'x-aspec-derived-from': '../../types/T.yaml#/v1.0',
      type: 'string',
      maxLength: 9,
      minLength: 3,
    });
    expect(emit.schema({ $ref: '#/components/schemas/T', maxLength: 9 }, scope)).toMatchObject({ maxLength: 9 });
    expect(emit.schema({ $ref: '#/components/schemas/T', description: 'd' }, scope)).toEqual({
      $ref: '../../types/T.yaml#/v1.0',
      description: 'd',
    });
    expect(emit.schema({ $ref: '#/components/schemas/I', title: 't' }, scope)).toEqual({
      'x-aspec-schema': 'I',
      type: 'object',
      title: 't',
    });
    expect(emit.schema({ $ref: '#/components/schemas/F' }, scope)).toEqual({ 'x-aspec-schema': 'F' });
    expect(emit.schema({ $ref: '#/components/schemas/Unknown' }, scope)).toEqual({
      $ref: '#/components/schemas/Unknown',
    });
    expect(emit.schema({ $ref: '#/components/schemas/P' }, scope)).toEqual({
      'x-aspec-schema': 'P',
      oneOf: [{ $ref: '../../schemas/GetAN.yaml#/v1.0' }],
      discriminator: { propertyName: 'k', mapping: { n: '../../schemas/GetAN.yaml#/v1.0', x: 'x.yaml' } },
    });
    expect(emit.next()?.path).toBe('types/T.yaml');
    const file = emit.next();
    expect(file).toEqual({ path: 'schemas/GetAN.yaml', component: 'N', name: 'GetAN', endpoint: 'getA' });
    expect(file === undefined ? undefined : emit.emitted(file)).toEqual({
      properties: { next: { $ref: './GetAN.yaml#/v1.0' } },
    });
    expect(emit.pathOf('N')).toBe('schemas/N.yaml');
    expect(emit.pathOf('Unplaced')).toBe('schemas/Unplaced.yaml');
    expect(emit.content('Missing')).toBe(true);
    expect([...emit.copies]).toEqual([
      ['I', new Set(['getA'])],
      ['F', new Set(['getA'])],
      ['P', new Set(['getA'])],
    ]);
  });

  it('derives an inline schema from an error model with a boolean content', () => {
    const emit = emitter({ E: true }, { E: 'error' });
    const scope = { from: 'schemas/X.yaml', chain: [], at: '' };
    expect(emit.schema({ $ref: '#/components/schemas/E', maxLength: 1 }, scope)).toEqual({
      $ref: './errors/E.yaml#/v1.0',
      maxLength: 1,
    });
  });
});

describe('example slots', () => {
  const operation: JsonObject = {
    parameters: [{ name: 'limit', in: 'query' }, 'scalar'],
    callbacks: { cb: { '{$u}': { post: { requestBody: {} } } } },
  };

  it('names slots after their positions', () => {
    expect(exampleSlot(operation, '/requestBody/content/application~1json/examples')).toBe('request:application/json');
    expect(exampleSlot(operation, '/responses/404/content/a~1b/examples')).toBe('response-404:a/b');
    expect(exampleSlot(operation, '/responses/200/headers/X-Rate/examples')).toBe('header-200-X-Rate');
    expect(exampleSlot(operation, '/responses/200/headers/X-Rate/content/t~1p/examples')).toBe('header-200-X-Rate:t/p');
    expect(exampleSlot(operation, '/parameters/0/examples')).toBe('parameter-query-limit');
    expect(exampleSlot(operation, '/parameters/0/content/a~1b/examples')).toBe('parameter-query-limit:a/b');
    expect(exampleSlot(operation, '/parameters/1/examples')).toBe('parameter-1');
    expect(exampleSlot(operation, '/callbacks/cb/{$u}/post/requestBody/content/a~1b/examples')).toBe(
      'callback-cb-{$u}-post-request:a/b',
    );
    expect(exampleSlot(operation, '/callbacks/nope/{$u}/post/requestBody/content/a~1b/examples')).toBe(
      'callback-nope-{$u}-post-request:a/b',
    );
    expect(exampleSlot(operation, '/other/examples')).toBe('/other/examples');
    expect(exampleSlot(operation, 'malformed')).toBe('malformed');
  });

  it('reads standard example markers', () => {
    expect(sharedExample('x', 'm')).toEqual({ example: 'x' });
    expect(sharedExample({ value: 1 }, 'm')).toEqual({ example: { value: 1 } });
    expect(sharedExample({ value: 1, m: 'Model' }, 'm')).toEqual({ model: 'Model', example: { value: 1 } });
  });
});

describe('emitEndpoint', () => {
  it('names extracted inline objects by position and keeps unique names', () => {
    const big = { properties: { a: {}, b: {}, c: {}, d: {}, e: {} } };
    const content: JsonObject = {
      parameters: [
        { name: 'param', in: 'query', schema: big },
        { in: 'query', schema: big },
      ],
      requestBody: { content: { 'a/b': { schema: big } } },
      responses: { '200': { headers: { 'X-H': { schema: big } }, content: { 'a/b': { schema: big } } } },
      callbacks: { cb: { '{$u}': { post: { requestBody: { content: { 'a/b': { schema: big } } } } } } },
    };
    const input = {
      route: { kind: 'path' as const, method: 'GET', path: '/a' },
      operationId: 'getA',
      file: 'api/a/getA.yaml',
      pointer: '/paths/~1a/get',
      content,
    };
    const all = state({}, {}, 'all');
    emitEndpoint(input, all);
    expect(all.changes.map((change) => (change.type === 'extraction' ? change.name : ''))).toEqual([
      'GetAParamParam2',
      'GetAParameters1Schema',
      'GetARequest',
      'GetAHeaderXH',
      'GetAResponse200',
      'GetACallbacksCbUPostRequestBodyContentABSchema',
    ]);
    const objects = state({}, {}, 'objects');
    emitEndpoint(
      { ...input, content: { requestBody: { content: { 'a/b': { schema: { properties: { a: {} } } } } } } },
      objects,
    );
    expect(objects.changes).toEqual([]);
    const marked = state({}, {}, 'all');
    emitEndpoint(
      {
        ...input,
        content: { requestBody: { content: { 'a/b': { schema: { 'x-aspec-schema': 'X', properties: {} } } } } },
      },
      marked,
    );
    emitEndpoint({ ...input, content: { requestBody: { content: { 'a/b': { schema: { $ref: '#/x' } } } } } }, marked);
    emitEndpoint({ ...input, content: { requestBody: { content: { 'a/b': { schema: true } } } } }, marked);
    emitEndpoint(
      { ...input, content: { requestBody: { content: { 'a/b': { schema: { type: 'string' } } } } } },
      marked,
    );
    expect(marked.changes).toEqual([]);
  });

  it('moves Example Objects to the endpoint examples file and webhooks get their marker', () => {
    const content: JsonObject = {
      requestBody: {
        content: { 'a/b': { examples: { One: { value: 1 }, Std: { value: 2, 'x-aspec-init-example': 'Err' } } } },
      },
      'x-ext': { examples: { kept: 1 } },
    };
    const input = {
      route: { kind: 'webhook' as const, method: 'POST', name: 'born' },
      operationId: 'postBorn',
      file: 'api/_webhooks/postBorn.yaml',
      pointer: '/webhooks/born/post',
      content,
    };
    const emitted = emitEndpoint(input, state({}, {}, 'off'));
    expect(emitted.value).toEqual({
      'x-aspec-webhook': 'POST born',
      'x-aspec-versions': { 'v1.0': 'BASELINE' },
      requestBody: {
        content: {
          'a/b': {
            examples: {
              One: { $ref: './_examples/postBorn.yaml#/request%3Aa~1b/One' },
              Std: { $ref: '../../examples/Err.yaml#/v1.0/Std' },
            },
          },
        },
      },
      'x-ext': { examples: { kept: 1 } },
    });
    expect(emitted.examples).toEqual({
      path: 'api/_webhooks/_examples/postBorn.yaml',
      value: { 'request:a/b': { One: { value: 1 } } },
    });
  });
});

describe('emitTree', () => {
  it('writes copies of per-endpoint files with the plain file in the copy change', () => {
    const doc: JsonObject = {
      openapi: '3.1.0',
      info: { title: 'T', version: '1' },
      components: {
        schemas: {
          N: { properties: { n: { $ref: '#/components/schemas/N' } } },
          U: { properties: { n: { $ref: '#/components/schemas/N' } } },
        },
      },
    };
    const content = {
      responses: { '200': { description: 'ok', content: { 'a/b': { schema: { $ref: '#/components/schemas/N' } } } } },
    };
    const tree = emitTree({
      doc,
      endpoints: [
        {
          route: { kind: 'path', method: 'GET', path: '/n' },
          operationId: 'getN',
          generated: false,
          pointer: '/paths/~1n/get',
          operation: content,
          content,
        },
      ],
      placement: {
        kinds: new Map<string, PlacementKind>([
          ['N', 'per-endpoint'],
          ['U', 'public'],
        ]),
        records: [
          { component: 'N', kind: 'per-endpoint', reach: ['getN'], users: ['getN'], reason: 'recursive' },
          { component: 'U', kind: 'public', reach: [], users: [], reason: 'unreached' },
        ],
        iterations: 0,
      },
      layout: { apiFolder: 'api', stripApiPathPrefix: '' },
      mode: 'isolated',
      extract: 'off',
      pathFields: {},
      provenance: { input: 'in.yaml', version: '3.1.0', origins: new Map() },
    });
    expect([...tree.files.keys()].sort()).toEqual([
      'api/n/getN.yaml',
      'openapi.yaml',
      'schemas/GetNN.yaml',
      'schemas/N.yaml',
      'schemas/U.yaml',
    ]);
    expect(tree.changes).toEqual([{ type: 'copy', component: 'N', copies: ['GetNN', 'N'] }]);
  });

  it('writes only the root document and endpoints for a document without components or with empty ones', () => {
    const content = { responses: { '204': { description: 'none' } } };
    const emit = (doc: JsonObject) =>
      emitTree({
        doc,
        endpoints: [
          {
            route: { kind: 'path', method: 'GET', path: '/ping' },
            operationId: 'ping',
            generated: false,
            pointer: '/paths/~1ping/get',
            operation: content,
            content,
          },
        ],
        placement: { kinds: new Map<string, PlacementKind>(), records: [], iterations: 0 },
        layout: { apiFolder: 'api', stripApiPathPrefix: '' },
        mode: 'shared',
        extract: 'off',
        pathFields: {},
        provenance: { input: 'in.yaml', version: '3.1.0', origins: new Map() },
      });
    const info = { title: 'T', version: '1' };
    for (const doc of [
      { openapi: '3.1.0', info },
      { openapi: '3.1.0', info, components: { parameters: {} } },
    ]) {
      const tree = emit(doc);
      expect([...tree.files.keys()].sort()).toEqual(['api/ping/ping.yaml', 'openapi.yaml']);
      expect(tree.changes).toEqual([]);
    }
  });
});
