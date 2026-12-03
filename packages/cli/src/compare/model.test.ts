import { describe, expect, it } from 'vite-plus/test';
import { getAtPointer, type Json, type JsonObject } from '../util/index.ts';
import {
  NodeFactory,
  buildModel,
  childOf,
  firstDifference,
  isFalseSchema,
  mappingId,
  materialize,
  refId,
  requirementText,
  schemaGraph,
  type ModelNode,
} from './index.ts';

const withSchema = (schema: Json, schemas: JsonObject = {}): JsonObject => ({
  openapi: '3.1.0',
  paths: {
    '/p': { get: { responses: { '200': { description: 'ok', content: { 'application/json': { schema } } } } } },
  },
  components: { schemas },
});

function operation(doc: JsonObject): ModelNode {
  const node = buildModel(doc).operations.get('GET /p');
  if (node === undefined) throw new Error('no operation');
  return node;
}

function schemaOf(doc: JsonObject): Json {
  return materialize(operation(doc), 32);
}

const RESPONSE_SCHEMA = ['responses', '200', 'content', 'application/json', 'schema'];

function responseSchema(doc: JsonObject): ModelNode | undefined {
  return RESPONSE_SCHEMA.reduce<ModelNode | undefined>((node, key) => childOf(node, key), operation(doc));
}

describe('references', () => {
  it('reads fragment and mapping ids', () => {
    expect(refId('#/components/schemas/A%20B')).toBe('/components/schemas/A B');
    expect(refId('#/a~1b')).toBe('/a~1b');
    expect(refId('a.yaml#/x')).toBeUndefined();
    expect(refId('#%E0')).toBeUndefined();
    expect(refId('#x')).toBeUndefined();
    expect(mappingId('#/components/schemas/A')).toBe('/components/schemas/A');
    expect(mappingId('Cat')).toBe('/components/schemas/Cat');
    expect(mappingId('./Cat.yaml')).toBeUndefined();
  });

  it('builds the schema reference graph with its cycles', () => {
    const doc: Json = {
      a: { properties: { b: { $ref: '#/b' }, d: { $ref: '#/d' } }, $defs: { x: { $ref: '#/z' } } },
      b: { items: { $ref: '#/a' } },
      d: { discriminator: { propertyName: 'k', mapping: { e: '#/e', f: 'F', g: 1, h: './h.yaml' } } },
      e: { $ref: '#/e' },
    };
    const graph = schemaGraph(doc, ['/a']);
    expect(graph.successors.get('/a')).toEqual(['/b', '/d']);
    expect(graph.successors.get('/d')).toEqual(['/components/schemas/F', '/e']);
    expect([...graph.cycles.keys()].sort()).toEqual(['/a', '/b', '/e']);
    expect(graph.cycles.get('/a')).toBe(graph.cycles.get('/b'));
    expect(graph.successors.get('/components/schemas/F')).toEqual([]);
  });
});

describe('schemas', () => {
  it('dereferences references and hashes equal schemas equally', () => {
    const inline = withSchema({ type: 'object', properties: { id: { type: 'string' } } });
    const referenced = withSchema(
      { $ref: '#/components/schemas/A' },
      { A: { type: 'object', properties: { id: { type: 'string' } } } },
    );
    expect(operation(inline).hash).toBe(operation(referenced).hash);
    expect(schemaOf(withSchema({ $ref: '#/components/schemas/Missing' }))).toMatchObject({
      responses: {
        '200': { content: { 'application/json': { schema: { $unresolved: '#/components/schemas/Missing' } } } },
      },
    });
    expect(materialize(responseSchema(withSchema({ $ref: 'other.yaml' })) ?? new NodeFactory().leaf(null, ''))).toEqual(
      { $unresolved: 'other.yaml' },
    );
  });

  it('normalizes boolean schemas and closed-object exclusions', () => {
    expect(responseSchema(withSchema(true))?.hash).toBe(responseSchema(withSchema({}))?.hash);
    expect(responseSchema(withSchema(false))?.hash).toBe(responseSchema(withSchema({ not: {} }))?.hash);
    expect(responseSchema(withSchema({ not: true }))?.hash).toBe(responseSchema(withSchema(false))?.hash);
    expect(isFalseSchema({ not: {}, 'x-aspec-schema': 'A' })).toBe(true);
    expect(isFalseSchema({ not: { type: 'string' } })).toBe(false);
    expect(isFalseSchema('x')).toBe(false);
    const closed = (extra: JsonObject): JsonObject =>
      withSchema({ type: 'object', additionalProperties: false, properties: { a: { type: 'string' }, ...extra } });
    expect(operation(closed({ b: false })).hash).toBe(operation(closed({})).hash);
    const required = withSchema({
      type: 'object',
      additionalProperties: false,
      required: ['b'],
      properties: { a: { type: 'string' }, b: false },
    });
    expect(operation(required).hash).not.toBe(operation(closed({})).hash);
  });

  it('keeps property order and sequences but not set order', () => {
    const a = withSchema({
      properties: { x: {}, y: {} },
      required: ['x', 'y'],
      enum: [1, 2],
      type: ['string', 'null'],
    });
    const b = withSchema({
      type: ['null', 'string'],
      enum: [1, 2],
      required: ['y', 'x'],
      properties: { x: {}, y: {} },
    });
    expect(operation(a).hash).toBe(operation(b).hash);
    expect(operation(withSchema({ properties: { y: {}, x: {} } })).hash).not.toBe(
      operation(withSchema({ properties: { x: {}, y: {} } })).hash,
    );
    expect(operation(withSchema({ enum: [2, 1] })).hash).not.toBe(operation(withSchema({ enum: [1, 2] })).hash);
    expect(
      schemaOf(
        withSchema({
          patternProperties: { '^x': { type: 'string' } },
          allOf: [{ type: 'string' }],
          'x-aspec-schema': 'A',
          $defs: { a: {} },
          xml: { name: 'x' },
          examples: 'x',
        }),
      ),
    ).toMatchObject({
      responses: {
        '200': {
          content: {
            'application/json': {
              schema: {
                patternProperties: { '^x': { type: 'string' } },
                allOf: [{ type: 'string' }],
                xml: { name: 'x' },
              },
            },
          },
        },
      },
    });
    expect(responseSchema(withSchema('string'))?.t).toBe('leaf');
    expect(
      materialize(responseSchema(withSchema({ const: [1, 2], default: [] })) ?? new NodeFactory().leaf(null, '')),
    ).toEqual({ const: [1, 2], default: [] });
    expect(schemaOf(withSchema({ $ref: 1, properties: 'x' }))).toMatchObject({
      responses: { '200': { content: { 'application/json': { schema: { $ref: 1, properties: 'x' } } } } },
    });
  });

  it('intersects $ref siblings where one keyword expresses it', () => {
    const target = {
      A: { type: 'object', maxLength: 10, minLength: 1, required: ['a'], enum: ['x', 'y', 'z'], title: 'T' },
    };
    const projected = withSchema(
      {
        $ref: '#/components/schemas/A',
        maxLength: 5,
        minLength: 2,
        required: ['b'],
        enum: ['y', 'z', 'w'],
        title: 'T',
        description: 'D',
      },
      target,
    );
    const merged = materialize(responseSchema(projected) ?? new NodeFactory().leaf(null, ''));
    expect(merged).toMatchObject({
      type: 'object',
      maxLength: 5,
      minLength: 2,
      enum: ['y', 'z'],
      title: 'T',
      description: 'D',
    });
    expect(getAtPointer(merged, '/required')).toEqual(expect.arrayContaining(['a', 'b']));
    const blocked = withSchema({ $ref: '#/components/schemas/A', properties: { a: false } }, target);
    expect(childOf(responseSchema(blocked), '$ref')).toBeDefined();
    const conflicting = buildModel(
      withSchema({ $ref: '#/components/schemas/A', title: 'Other', maxLength: 'x' }, target),
    );
    expect(conflicting.refSiblingConflicts).toEqual([
      { pointer: '/paths/~1p/get/responses/200/content/application~1json/schema', keyword: 'maxLength' },
      { pointer: '/paths/~1p/get/responses/200/content/application~1json/schema', keyword: 'title' },
    ]);
    const lists = buildModel(
      withSchema(
        { $ref: '#/components/schemas/L', type: ['string'], allOf: [{ minimum: 1 }], $comment: 'kept' },
        { L: { type: ['string', 'null'], allOf: [{ maximum: 1 }] } },
      ),
    );
    expect(lists.refSiblingConflicts.map((conflict) => conflict.keyword)).toEqual(['allOf', 'type']);
    const unmergeable = buildModel(
      withSchema({ $ref: '#/components/schemas/B', maxLength: 3 }, { B: { $ref: '#/components/schemas/C' }, C: true }),
    );
    expect(unmergeable.refSiblingConflicts).toEqual([]);
  });

  it('canonicalizes reference cycles independently of names', () => {
    const tree = (a: string, b: string): JsonObject =>
      withSchema(
        { $ref: `#/components/schemas/${a}` },
        {
          [a]: {
            type: 'object',
            properties: { child: { $ref: `#/components/schemas/${b}` }, self: { $ref: `#/components/schemas/${a}` } },
          },
          [b]: { type: 'object', properties: { parent: { $ref: `#/components/schemas/${a}` } } },
        },
      );
    expect(operation(tree('Node', 'Leaf')).hash).toBe(operation(tree('Renamed', 'Other')).hash);
    const self = withSchema(
      { $ref: '#/components/schemas/L' },
      { L: { type: 'object', properties: { next: { $ref: '#/components/schemas/L' } } } },
    );
    const node = responseSchema(self);
    expect(node?.scc?.members).toHaveLength(1);
    expect(materialize(node ?? new NodeFactory().leaf(null, ''))).toEqual({
      type: 'object',
      properties: { next: { $cycle: 0 } },
    });
    const twice = withSchema(
      { type: 'object', properties: { a: { $ref: '#/components/schemas/L' }, b: { $ref: '#/components/schemas/L' } } },
      { L: { properties: { next: { $ref: '#/components/schemas/L' } } } },
    );
    expect(buildModel(twice).operations.size).toBe(1);
  });

  it('records discriminator facts with explicit and implicit mappings, inside cycles too', () => {
    const pets = (extra: JsonObject = {}): JsonObject =>
      withSchema(
        { $ref: '#/components/schemas/Pet' },
        {
          Pet: {
            oneOf: [
              { $ref: '#/components/schemas/Cat' },
              { $ref: '#/components/schemas/Dog' },
              { $ref: '#/components/schemas/Cat' },
              { type: 'object' },
              { $ref: '#/x/y' },
            ],
            anyOf: 'nope',
            discriminator: {
              propertyName: 'kind',
              mapping: { kitty: '#/components/schemas/Cat', bad: 1 },
              'x-aspec-note': 'n',
            },
          },
          Cat: { type: 'object', properties: { kind: { const: 'kitty' } } },
          Dog: { type: 'object', properties: { owner: { $ref: '#/components/schemas/Pet' } } },
          ...extra,
        },
      );
    const model = buildModel(pets());
    expect(model.discriminators).toHaveLength(1);
    expect(Object.keys(model.discriminators[0]?.values ?? {})).toEqual(['Dog', 'kitty']);
    const plain = buildModel(
      withSchema({ discriminator: { propertyName: 'k' }, oneOf: [{ $ref: '#/components/schemas/A' }] }, { A: {} }),
    );
    expect(plain.discriminators[0]).toMatchObject({ propertyName: 'k' });
    const two = buildModel(
      withSchema({ allOf: [{ discriminator: { propertyName: 'a' } }, { discriminator: { propertyName: 'b' } }] }),
    );
    expect(two.discriminators.map((fact) => fact.propertyName).sort()).toEqual(['a', 'b']);
    const odd = buildModel(withSchema({ discriminator: { propertyName: 3 } }));
    expect(odd.discriminators[0]).toMatchObject({ propertyName: '', values: {} });
  });
});

describe('documents', () => {
  it('resolves non-schema components, link operationRefs, callbacks and Path Item references', () => {
    const doc: JsonObject = {
      openapi: '3.1.0',
      paths: {
        '/a': { $ref: '#/components/pathItems/A', summary: 'A' },
        '/b': { $ref: '#/components/pathItems/Missing' },
        '/c': 'nope',
        'x-ignored': {},
      },
      webhooks: { hook: { post: { responses: { '200': { description: 'ok' } } } } },
      components: {
        pathItems: {
          A: {
            description: 'path',
            get: {
              operationId: 'getA',
              parameters: [{ $ref: '#/components/parameters/P' }],
              requestBody: { $ref: '#/components/requestBodies/Missing' },
              responses: {
                '200': {
                  description: 'ok',
                  links: { self: { operationRef: '#/paths/~1a/get' }, kept: { operationRef: '#/x', operationId: 'y' } },
                  headers: { 'X-H': { $ref: '#/components/headers/H' } },
                },
              },
              callbacks: {
                done: {
                  '{$url}': { post: { responses: { '200': { description: 'ok' } } } },
                  '{$x}': { $ref: '#/components/pathItems/Hook' },
                },
              },
              servers: [{ url: 'https://own' }],
            },
          },
          Hook: { parameters: [], summary: 'hook' },
        },
        parameters: { P: { name: 'p', in: 'query', schema: { type: 'string' } } },
        headers: { H: { schema: { type: 'integer' } } },
        callbacks: { Unused: { '{$u}': { get: {} } } },
      },
    };
    const model = buildModel(doc);
    expect([...model.operations.keys()]).toEqual(['GET /a', 'webhook POST hook']);
    expect(model.operationIds.get('GET /a')).toBe('getA');
    expect(model.unused.has('callbacks/Unused')).toBe(true);
    expect(model.unused.has('parameters/P')).toBe(false);
    const json = JSON.stringify(materialize(model.operations.get('GET /a') ?? new NodeFactory().leaf(null, ''), 40));
    expect(json).toContain('"operationId":"getA"');
    expect(json).toContain('"$unresolved":"#/components/requestBodies/Missing"');
    expect(json).toContain('"url":"https://own"');
    expect(materialize(model.root, 8)).toMatchObject({ '~paths': { '/a': { summary: 'A', description: 'path' } } });
  });

  it('rewrites link operationRefs and keeps every security scheme', () => {
    const doc: JsonObject = {
      openapi: '3.1.0',
      paths: {
        '/a': {
          get: {
            operationId: 'getA',
            responses: {
              '200': {
                description: 'ok',
                links: {
                  self: { operationRef: '#/paths/~1a/get' },
                  both: { operationRef: '#/paths/~1a/get', operationId: 'x' },
                  noId: { operationRef: '#/paths/~1b/get' },
                  external: { operationRef: 'other.yaml#/x' },
                },
              },
            },
          },
        },
        '/b': { get: { responses: {} } },
      },
      components: {
        securitySchemes: { b: { type: 'http', scheme: 'basic' }, a: { $ref: '#/components/securitySchemes/b' } },
      },
    };
    const model = buildModel(doc);
    const links = JSON.stringify(materialize(model.operations.get('GET /a') ?? new NodeFactory().leaf(null, ''), 20));
    expect(links).toContain('"self":{"operationId":"getA"}');
    expect(links).toContain('"both":{"operationId":"x","operationRef":"#/paths/~1a/get"}');
    expect(links).toContain('"noId":{"operationRef":"#/paths/~1b/get"}');
    expect([...model.schemes.keys()]).toEqual(['a', 'b']);
    expect(model.schemes.get('a')?.hash).toBe(model.schemes.get('b')?.hash);
  });

  it('tolerates odd values in non-schema positions', () => {
    const doc: JsonObject = {
      openapi: '3.1.0',
      info: [],
      security: [{ a: [] }],
      paths: {
        '/a': {
          parameters: [{ $ref: '#/components/parameters/Missing' }, { $ref: 'other.yaml' }],
          get: { security: [{ b: [] }], responses: { '200': { $ref: 'other.yaml#/r' } } },
        },
        '/b': { get: { responses: {} } },
        '/d': { $ref: '#/info' },
      },
    };
    const model = buildModel(doc);
    expect(model.security.map((fact) => fact.scope)).toEqual(['GET /a', 'GET /b', 'root']);
    expect(
      JSON.stringify(materialize(model.operations.get('GET /a') ?? new NodeFactory().leaf(null, ''), 10)),
    ).toContain('"$unresolved":"other.yaml#/r"');
    expect(materialize(model.root, 4)).toMatchObject({ info: [] });
  });

  it('formats security requirements canonically', () => {
    expect(requirementText({ b: ['y', 'x'], a: [] })).toBe('a[]+b[x,y]');
    expect(requirementText({})).toBe('{}');
    expect(requirementText({ a: 'x' })).toBe('a[]');
    expect(requirementText('x')).toBe('"x"');
  });
});

describe('nodes', () => {
  it('interns equal nodes and materializes them with a depth limit', () => {
    const nodes = new NodeFactory();
    const a = nodes.map([['x', nodes.leaf(1, '/a/x')]], '/a');
    const b = nodes.map([['x', nodes.leaf(1, '/b/x')]], '/b');
    expect(a).toBe(b);
    expect(materialize(a, 0)).toEqual({ x: { $hash: nodes.leaf(1, '').hash } });
    expect(materialize(nodes.set([nodes.leaf(2, ''), nodes.leaf(1, '')], ''))).toEqual(
      materialize(nodes.set([nodes.leaf(1, ''), nodes.leaf(2, '')], '')),
    );
    expect(materialize(nodes.cycle(3, ''))).toEqual({ $cycle: 3 });
    expect(childOf(nodes.leaf(1, ''), 'x')).toBeUndefined();
    expect(childOf(undefined, 'x')).toBeUndefined();
  });

  it('finds the first difference through maps, lists and cycles', () => {
    const before = withSchema({
      type: 'object',
      properties: { a: { type: 'string' }, b: { type: 'string' } },
      required: ['a'],
      allOf: [{}, { title: 'x' }],
    });
    const after = withSchema({
      type: 'object',
      properties: { b: { type: 'string' }, a: { type: 'string' } },
      required: ['b'],
      allOf: [{}],
    });
    const pair = firstDifference(operation(before), operation(after), { before, after });
    expect(pair).toEqual({
      before: '/paths/~1p/get/responses/200/content/application~1json/schema/allOf/1',
      after: '/paths/~1p/get/responses/200/content/application~1json/schema/allOf',
    });
    expect(firstDifference(operation(before), operation(before))).toBeUndefined();
  });
});
