import { describe, expect, it } from 'vite-plus/test';
import { getAtPointer, type Json, type JsonObject } from '../../src/util/index.ts';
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
  SchemaBuilder,
  type ModelNode,
} from '../../src/compare/index.ts';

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

describe('SchemaBuilder', () => {
  it('stops at a reference that resolves back into the schema being built, outside the known cycles', () => {
    const doc: Json = { a: { $ref: '#/a' }, b: { items: { $ref: '#/b' } } };
    const builder = new SchemaBuilder({ doc, graph: schemaGraph(doc, []), nodes: new NodeFactory() });
    expect(materialize(builder.deref('/a', ''))).toEqual({ $unresolved: '#/a' });
    expect(materialize(builder.deref('/b', ''))).toEqual({ items: { $unresolved: '#/b' } });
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
    const blocked = withSchema({ $ref: '#/components/schemas/A', discriminator: { propertyName: 'a' } }, target);
    expect(childOf(responseSchema(blocked), '$ref')).toBeDefined();
    const conflicting = buildModel(
      withSchema({ $ref: '#/components/schemas/A', title: 'Other', maxLength: 'x' }, target),
    );
    expect(conflicting.refSiblingConflicts).toEqual([
      { pointer: '/paths/~1p/get/responses/200/content/application~1json/schema', keyword: 'maxLength' },
    ]);
    const lists = buildModel(
      withSchema(
        { $ref: '#/components/schemas/L', const: 'a', format: 'x', $comment: 'kept' },
        { L: { const: 'b', format: 'y' } },
      ),
    );
    expect(lists.refSiblingConflicts.map((conflict) => conflict.keyword)).toEqual(['const', 'format']);
    const unmergeable = buildModel(
      withSchema({ $ref: '#/components/schemas/B', maxLength: 3 }, { B: { $ref: '#/components/schemas/C' }, C: true }),
    );
    expect(unmergeable.refSiblingConflicts).toEqual([]);
  });

  it('merges annotation siblings of a projection into its target, the projection winning', () => {
    const target = {
      A: { type: 'object', description: 'base', title: 'B', deprecated: false, examples: ['a'], readOnly: false },
    };
    const projected = withSchema(
      {
        $ref: '#/components/schemas/A',
        description: 'use site',
        title: 'U',
        deprecated: true,
        examples: ['b', 'a'],
        readOnly: true,
        $comment: 'c',
      },
      target,
    );
    expect(buildModel(projected).refSiblingConflicts).toEqual([]);
    expect(materialize(responseSchema(projected) ?? new NodeFactory().leaf(null, ''))).toEqual({
      type: 'object',
      description: 'use site',
      title: 'U',
      deprecated: true,
      examples: ['a', 'b'],
      readOnly: true,
      $comment: 'c',
    });
    const kept = withSchema({ $ref: '#/components/schemas/A', deprecated: false, readOnly: false }, target);
    expect(materialize(responseSchema(kept) ?? new NodeFactory().leaf(null, ''))).toMatchObject({
      deprecated: false,
      readOnly: false,
    });
    const flagged = withSchema({ $ref: '#/components/schemas/F', deprecated: false }, { F: { deprecated: true } });
    expect(materialize(responseSchema(flagged) ?? new NodeFactory().leaf(null, ''))).toEqual({ deprecated: true });
  });

  it('merges narrowing siblings of a projection: exclusions, tightened and new properties, required', () => {
    const base = {
      Order: {
        type: 'object',
        properties: {
          id: { type: 'string', readOnly: true },
          note: { type: 'string', maxLength: 500, description: 'Note' },
          total: { $ref: '#/components/schemas/Money', description: 'Sum' },
        },
      },
      Money: { type: 'object', properties: { amount: { type: 'number' }, currency: { type: 'string' } } },
    };
    const projection = withSchema(
      {
        $ref: '#/components/schemas/Order',
        required: ['note'],
        properties: {
          id: false,
          note: { maxLength: 32, description: 'Short note' },
          total: { properties: { currency: false } },
          extra: { type: 'integer' },
        },
      },
      base,
    );
    const model = buildModel(projection);
    expect(model.refSiblingConflicts).toEqual([]);
    const merged = materialize(responseSchema(projection) ?? new NodeFactory().leaf(null, ''), 32);
    expect(merged).toEqual({
      type: 'object',
      required: ['note'],
      properties: {
        id: false,
        note: { type: 'string', maxLength: 32, description: 'Short note' },
        total: { type: 'object', description: 'Sum', properties: { amount: { type: 'number' }, currency: false } },
        extra: { type: 'integer' },
      },
    });
    const inline = withSchema({
      type: 'object',
      required: ['note'],
      properties: {
        id: false,
        note: { type: 'string', maxLength: 32, description: 'Short note' },
        total: { type: 'object', description: 'Sum', properties: { amount: { type: 'number' }, currency: false } },
        extra: { type: 'integer' },
      },
    });
    expect(responseSchema(projection)?.hash).toBe(responseSchema(inline)?.hash);
  });

  it('folds a schema that inherits one base into the base, its own properties first and placeholders inherited', () => {
    const base = {
      Common: {
        type: 'object',
        required: ['name'],
        properties: { name: { type: 'string', maxLength: 64 }, mode: { type: 'string', enum: ['a', 'b'] } },
      },
    };
    const inherited = withSchema(
      {
        properties: { id: { type: 'integer' }, name: {}, mode: { enum: ['a'] }, lps: { items: { minimum: 1 } } },
        allOf: [{ $ref: '#/components/schemas/Common' }],
      },
      {
        ...base,
        Common: {
          ...base.Common,
          properties: { ...base.Common.properties, lps: { type: 'array', items: { type: 'integer' } } },
        },
      },
    );
    const flat = withSchema({
      type: 'object',
      required: ['name'],
      properties: {
        id: { type: 'integer' },
        name: { type: 'string', maxLength: 64 },
        mode: { type: 'string', enum: ['a'] },
        lps: { type: 'array', items: { type: 'integer', minimum: 1 } },
      },
    });
    // the placeholder `{}` takes the base's field, not "any value"; the order is the schema's own
    expect(responseSchema(inherited)?.hash).toBe(responseSchema(flat)?.hash);
    const partial = withSchema(
      { properties: { id: { type: 'integer' } }, allOf: [{ $ref: '#/components/schemas/Common' }] },
      base,
    );
    const properties = childOf(responseSchema(partial), 'properties');
    expect(properties?.t === 'omap' ? properties.entries.map(([name]) => name) : []).toEqual(['id', 'name', 'mode']);
    const unfolded = (schema: JsonObject, schemas: JsonObject = base): boolean =>
      childOf(responseSchema(withSchema(schema, schemas)), 'allOf') !== undefined;
    const part = { $ref: '#/components/schemas/Common' };
    // two parts, a part with more than a reference, a sibling that depends on its neighbours, a base on a cycle,
    // a base that is no object schema, and a fold without a single-keyword intersection stay as written
    expect(unfolded({ properties: { id: {} }, allOf: [part, { minProperties: 1 }] })).toBe(true);
    expect(unfolded({ properties: { id: {} }, allOf: [{ ...part, description: 'd' }] })).toBe(true);
    expect(unfolded({ properties: { id: {} }, allOf: [part], additionalProperties: false })).toBe(true);
    expect(unfolded({ properties: { id: {} }, allOf: [part, part] })).toBe(true);
    expect(unfolded({ properties: { id: {} }, allOf: [true] })).toBe(true);
    expect(
      unfolded(
        { allOf: [{ $ref: '#/components/schemas/R' }] },
        { R: { type: 'object', properties: { r: { $ref: '#/components/schemas/R' } } } },
      ),
    ).toBe(true);
    expect(unfolded({ allOf: [{ $ref: '#/components/schemas/S' }] }, { S: 'odd' })).toBe(true);
    expect(
      unfolded(
        { properties: { name: { const: 1 } }, allOf: [part] },
        { Common: { properties: { name: { const: 2 } } } },
      ),
    ).toBe(true);
    expect(unfolded({ properties: { id: {} }, allOf: 'odd' })).toBe(true);
  });

  it('intersects items siblings with the items of an array target, and only of an array target', () => {
    const targets = {
      List: { type: 'array' },
      Typed: { type: 'array', items: { type: 'string' } },
      Tuple: { type: 'array', prefixItems: [{ type: 'string' }] },
      Untyped: { maxItems: 3 },
    };
    const merged = (schema: JsonObject) =>
      materialize(responseSchema(withSchema(schema, targets)) ?? new NodeFactory().leaf(null, ''));
    const conflicts = (schema: JsonObject): readonly string[] =>
      buildModel(withSchema(schema, targets)).refSiblingConflicts.map((conflict) => conflict.keyword);
    expect(merged({ $ref: '#/components/schemas/List', items: { type: 'integer' } })).toEqual({
      type: 'array',
      items: { type: 'integer' },
    });
    expect(merged({ $ref: '#/components/schemas/Typed', items: { maxLength: 3 } })).toEqual({
      type: 'array',
      items: { type: 'string', maxLength: 3 },
    });
    // positions the target already evaluates with prefixItems, and a target without an array type
    expect(conflicts({ $ref: '#/components/schemas/Tuple', items: { type: 'integer' } })).toEqual(['items']);
    expect(conflicts({ $ref: '#/components/schemas/Untyped', items: { type: 'integer' } })).toEqual(['items']);
  });

  it('keeps a projection unmerged where a sibling has no single-keyword intersection', () => {
    const closed = {
      C: { type: 'object', additionalProperties: false, properties: { a: { type: 'string' } } },
      P: { type: 'object', patternProperties: { '^x': { type: 'string' } } },
      T: { type: ['string', 'null'], allOf: [{ maxLength: 9 }], pattern: 'a' },
      R: { type: 'object', properties: { r: { $ref: '#/components/schemas/R' } } },
      O: { oneOf: [{ maximum: 1 }] },
      B: { properties: 'odd' },
      M: { type: { odd: true } },
      N: { multipleOf: 2 },
    };
    const conflicts = (schema: JsonObject): readonly string[] =>
      buildModel(withSchema(schema, closed)).refSiblingConflicts.map((conflict) => conflict.keyword);
    expect(conflicts({ $ref: '#/components/schemas/C', properties: { b: { type: 'string' } } })).toEqual([
      'properties',
    ]);
    expect(conflicts({ $ref: '#/components/schemas/P', properties: { b: {} } })).toEqual(['properties']);
    expect(conflicts({ $ref: '#/components/schemas/C', properties: { a: { $ref: '#/x', maxLength: 1 } } })).toEqual([
      'properties',
    ]);
    expect(conflicts({ $ref: '#/components/schemas/C', properties: { a: { items: {} } } })).toEqual(['properties']);
    expect(conflicts({ $ref: '#/components/schemas/C', properties: 'odd' })).toEqual(['properties']);
    expect(conflicts({ $ref: '#/components/schemas/T', type: 'integer' })).toEqual(['type']);
    expect(conflicts({ $ref: '#/components/schemas/T', pattern: 'b' })).toEqual(['pattern']);
    expect(conflicts({ $ref: '#/components/schemas/T', allOf: 'odd' })).toEqual(['allOf']);
    expect(conflicts({ $ref: '#/components/schemas/O', oneOf: [{ minimum: 1 }] })).toEqual(['oneOf']);
    expect(conflicts({ $ref: '#/components/schemas/B', properties: { a: false } })).toEqual(['properties']);
    expect(conflicts({ $ref: '#/components/schemas/M', type: 'string' })).toEqual(['type']);
    expect(conflicts({ $ref: '#/components/schemas/N', multipleOf: 3 })).toEqual(['multipleOf']);
    expect(conflicts({ $ref: '#/components/schemas/R', properties: { r: { maxLength: 1 } } })).toEqual(['properties']);
    const closedExclusion = withSchema({ $ref: '#/components/schemas/C', properties: { a: false, b: false } }, closed);
    expect(materialize(responseSchema(closedExclusion) ?? new NodeFactory().leaf(null, ''))).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: {},
    });
    const merged = (schema: JsonObject): Json =>
      materialize(responseSchema(withSchema(schema, closed)) ?? new NodeFactory().leaf(null, ''));
    expect(merged({ $ref: '#/components/schemas/T', type: 'string', allOf: [{ minLength: 1 }] })).toEqual({
      type: 'string',
      allOf: [{ maxLength: 9 }, { minLength: 1 }],
      pattern: 'a',
    });
    const types = getAtPointer(
      merged({ $ref: '#/components/schemas/T', type: ['null', 'string', 'integer'] }),
      '/type',
    );
    expect(new Set(Array.isArray(types) ? types : [])).toEqual(new Set(['string', 'null']));
    const narrowed = getAtPointer(
      materialize(
        responseSchema(
          withSchema(
            { $ref: '#/components/schemas/U', type: ['null', 'string'] },
            { U: { type: ['string', 'null', 'integer'] } },
          ),
        ) ?? new NodeFactory().leaf(null, ''),
      ),
      '/type',
    );
    expect(new Set(Array.isArray(narrowed) ? narrowed : [])).toEqual(new Set(['string', 'null']));
    expect(merged({ $ref: '#/components/schemas/C', properties: { a: true } })).toEqual(closed.C);
    expect(merged({ $ref: '#/components/schemas/C', properties: { a: {} } })).toEqual(closed.C);
    const open = { O: { type: 'object', properties: { a: true, b: false, c: {} } } };
    expect(
      materialize(
        responseSchema(
          withSchema({ $ref: '#/components/schemas/O', properties: { a: { type: 'string' }, b: {}, c: false } }, open),
        ) ?? new NodeFactory().leaf(null, ''),
      ),
    ).toEqual({ type: 'object', properties: { a: { type: 'string' }, b: false, c: false } });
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
