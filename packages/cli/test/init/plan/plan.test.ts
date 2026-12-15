import { describe, expect, it } from 'vite-plus/test';
import type { Finding } from '../../../src/report/index.ts';
import { getAtPointer, objectFromEntries, type Json, type JsonObject } from '../../../src/util/index.ts';
import { InitStop } from '../../../src/init/findings.ts';
import { explicitMappings } from '../../../src/init/plan/discriminators.ts';
import { planEndpoints, resolvePathItem } from '../../../src/init/plan/endpoints.ts';
import { isErrorStatus, liftErrorResponses, responseClasses } from '../../../src/init/plan/errors.ts';
import { buildSchemaGraph, closureOf, useClassAt } from '../../../src/init/plan/graph.ts';
import { inlineComponents } from '../../../src/init/plan/inline.ts';
import { convertLinks } from '../../../src/init/plan/links.ts';
import { renamePlan, renameSchemas } from '../../../src/init/plan/names.ts';
import { countUsers, placeSchemas, type PlacementInput } from '../../../src/init/plan/placement.ts';
import { planImport, type PlanOptions } from '../../../src/init/plan/plan.ts';
import { promoteTargets, promotionName } from '../../../src/init/plan/promote.ts';
import { componentName, internalPointer, refOf, schemaRef, textOf } from '../../../src/init/plan/refs.ts';
import { isEnumShape, isSimpleShape } from '../../../src/init/plan/shapes.ts';
import { eachSchema, mappingRefs, SCHEMA, transform } from '../../../src/init/plan/walk.ts';

const ok = { description: 'ok' };

function doc(paths: JsonObject, components: JsonObject = {}, extra: JsonObject = {}): JsonObject {
  return { openapi: '3.1.0', info: { title: 'T', version: '1' }, paths, components, ...extra };
}

function body(schema: Json): JsonObject {
  return { content: { 'application/json': { schema } } };
}

function stopped(run: () => unknown): readonly Finding[] {
  try {
    run();
  } catch (error) {
    if (error instanceof InitStop) return error.findings;
    throw error;
  }
  throw new Error('expected InitStop');
}

const rules = (findings: readonly Finding[]): string[] =>
  findings.map((finding) => `${finding.rule} ${finding.message.template}`);

const OPTIONS: PlanOptions = {
  mode: 'shared',
  localTypes: false,
  extract: 'objects',
  dropUnused: false,
  operationIds: new Map(),
  nameMap: new Map(),
  layout: { apiFolder: 'api', stripApiPathPrefix: '' },
  provenance: { input: 'in.yaml', version: '3.1.0' },
};

describe('refs', () => {
  it('reads internal references and component names', () => {
    expect(internalPointer('#/components/schemas/A%20B')).toBe('/components/schemas/A B');
    expect(internalPointer('x.yaml#/a')).toBeUndefined();
    expect(componentName('#/components/schemas/A')).toBe('A');
    expect(componentName('#/components/schemas/A/properties/b')).toBeUndefined();
    expect(componentName('#/components/responses/R', 'responses')).toBe('R');
    expect(componentName('x.yaml')).toBeUndefined();
    expect(schemaRef('A/B')).toBe('#/components/schemas/A~1B');
    expect(refOf('x')).toBeUndefined();
    expect(refOf({ $ref: 1 })).toBeUndefined();
    expect(textOf('a')).toBe('a');
    expect(textOf(1)).toBe('1');
    expect(textOf(undefined)).toBe('null');
  });
});

describe('walk', () => {
  it('visits schema nodes and leaves opaque positions alone', () => {
    const value: JsonObject = { properties: { a: { $ref: '#/x' } }, examples: [{ $ref: 'data' }] };
    const seen: string[] = [];
    eachSchema(value, SCHEMA, (_, pointer) => seen.push(pointer));
    expect(seen).toEqual(['', '/properties/a']);
    expect(transform('text', SCHEMA, (node) => node)).toBe('text');
    expect(mappingRefs({ discriminator: { mapping: { a: '#/a', b: 1 } } })).toEqual(['#/a']);
  });
});

describe('shapes', () => {
  it('recognises enums', () => {
    expect(isEnumShape({ type: 'string', enum: ['a'] })).toBe(true);
    expect(isEnumShape({ enum: ['a', 1], description: 'd', 'x-e': 1 })).toBe(true);
    expect(isEnumShape({ oneOf: [{ const: 'a', title: 't' }] })).toBe(true);
    expect(isEnumShape({ type: ['string', 'null'], enum: ['a', null] })).toBe(true);
    expect(isEnumShape({ enum: [{ a: 1 }] })).toBe(false);
    expect(isEnumShape({ enum: ['a'], oneOf: [{ const: 'a' }] })).toBe(false);
    expect(isEnumShape({ oneOf: [] })).toBe(false);
    expect(isEnumShape({ oneOf: [{ const: 'a', type: 'string' }] })).toBe(false);
    expect(isEnumShape({ oneOf: [1] })).toBe(false);
    expect(isEnumShape({ enum: ['a'], maxLength: 1 })).toBe(false);
    expect(isEnumShape({ type: 'object', enum: ['a'] })).toBe(false);
    expect(isEnumShape({ type: ['string', 'integer'], enum: ['a'] })).toBe(false);
    expect(isEnumShape({ type: 3, enum: ['a'] })).toBe(false);
    expect(isEnumShape({ type: 'string' })).toBe(false);
    expect(isEnumShape(true)).toBe(false);
  });

  it('recognises simple types', () => {
    expect(isSimpleShape({ type: 'string', format: 'uuid', description: 'id' })).toBe(true);
    expect(isSimpleShape({ type: 'string', enum: ['a'] })).toBe(false);
    expect(isSimpleShape({ maxLength: 1 })).toBe(false);
    expect(isSimpleShape(null)).toBe(false);
  });
});

describe('discriminators', () => {
  it('adds implicit oneOf/anyOf members and normalizes bare names', () => {
    const input = doc(
      {},
      {
        schemas: {
          P: {
            oneOf: [{ $ref: '#/components/schemas/A' }, { type: 'object' }],
            anyOf: [{ $ref: '#/components/schemas/B' }, { $ref: '#/components/schemas/A' }],
            discriminator: { propertyName: 'k', mapping: { b: 'B', c: '#/components/schemas/C', d: 'x.yaml' } },
          },
          Q: { oneOf: [{ $ref: '#/components/schemas/A' }], discriminator: { propertyName: 'k', mapping: { A: 'A' } } },
          R: { discriminator: { propertyName: 'k' } },
          S: { discriminator: { mapping: {} } },
        },
      },
    );
    const result = explicitMappings(input);
    expect(getAtPointer(result.doc, '/components/schemas/P/discriminator/mapping')).toEqual({
      b: '#/components/schemas/B',
      c: '#/components/schemas/C',
      d: 'x.yaml',
      A: '#/components/schemas/A',
    });
    expect(getAtPointer(result.doc, '/components/schemas/Q/discriminator/mapping')).toEqual({
      A: '#/components/schemas/A',
    });
    expect(getAtPointer(result.doc, '/components/schemas/R/discriminator')).toEqual({ propertyName: 'k' });
    expect(result.mappings).toEqual([{ pointer: '/components/schemas/P', added: ['A'] }]);
  });
});

describe('names', () => {
  it('plans --name-map renames and valid names for invalid ones', () => {
    expect([...renamePlan(['Interval type', 'IntervalType', 'A', 'B'], new Map([['A', 'Alpha']]))]).toEqual([
      ['Interval type', 'IntervalType2'],
      ['A', 'Alpha'],
    ]);
    expect([...renamePlan(['%%'], new Map())]).toEqual([['%%', 'Schema']]);
  });

  it('renames a valid name that collides with an earlier one after ASCII case folding (TR-004)', () => {
    expect([...renamePlan(['Node', 'node', 'NODE', 'Other'], new Map())]).toEqual([
      ['node', 'Node2'],
      ['NODE', 'NODE3'],
    ]);
    expect([...renamePlan(['Alpha', 'alpha'], new Map([['Alpha', 'Beta']]))]).toEqual([['Alpha', 'Beta']]);
    expect([...renamePlan(['beta', 'X'], new Map([['X', 'Beta']]))]).toEqual([
      ['beta', 'Beta2'],
      ['X', 'Beta'],
    ]);
  });

  it('renames components and their references, and refuses unknown --name-map names', () => {
    const input = doc(
      { '/a': { get: { responses: { '200': body({ $ref: '#/components/schemas/A/properties/x' }) } } } },
      { schemas: { A: { properties: { x: { type: 'string' } } }, B: { $ref: '#/components/schemas/A' } } },
    );
    const renamed = renameSchemas(input, new Map([['A', 'Alpha']]));
    expect(Object.keys(getAtPointer(renamed.doc, '/components/schemas') ?? {})).toEqual(['Alpha', 'B']);
    expect(getAtPointer(renamed.doc, '/components/schemas/B/$ref')).toBe('#/components/schemas/Alpha');
    expect(getAtPointer(renamed.doc, '/paths/~1a/get/responses/200/content/application~1json/schema/$ref')).toBe(
      '#/components/schemas/Alpha/properties/x',
    );
    expect(renamed.changes).toEqual([{ type: 'rename', kind: 'schema', from: 'A', to: 'Alpha' }]);
    expect(rules(renameSchemas(input, new Map([['Z', 'Y']])).findings)).toEqual(['IN-006 invalid-option']);
    expect(renameSchemas(doc({}), new Map()).changes).toEqual([]);
    const noSchemas = { ...doc({}), components: { responses: {} } };
    expect(renameSchemas({ ...noSchemas, x: { $ref: '#/components/schemas/A' } }, new Map()).doc).toBeDefined();
  });
});

describe('promotions', () => {
  it('promotes sub-pointer targets and $defs entries', () => {
    const input = doc(
      { '/a': { get: { responses: { '200': body({ $ref: '#/components/schemas/A/properties/b' }) } } } },
      {
        schemas: {
          A: {
            properties: { b: { type: 'integer' }, c: { $ref: '#/components/schemas/A/$defs/D' } },
            $defs: { D: { type: 'string' } },
          },
          AB: { type: 'boolean' },
          Ext: { $ref: 'x.yaml' },
        },
      },
    );
    const promoted = promoteTargets(input);
    expect(promoted.promotions).toEqual([
      { pointer: '/components/schemas/A/$defs/D', name: 'AD' },
      { pointer: '/components/schemas/A/properties/b', name: 'AB2' },
    ]);
    expect(getAtPointer(promoted.doc, '/components/schemas/A/$defs')).toBeUndefined();
    expect(getAtPointer(promoted.doc, '/components/schemas/A/properties/c/$ref')).toBe('#/components/schemas/AD');
    expect(promoted.changes).toContainEqual({
      type: 'promotion',
      name: 'AB2',
      source: '/components/schemas/A/properties/b',
    });
  });

  it('refuses references to the whole document or to nothing (RF-002)', () => {
    const input = doc({}, { schemas: { A: { $ref: '#' }, B: { $ref: '#/nope' } } });
    expect(rules(stopped(() => promoteTargets(input)))).toEqual(['RF-002 root-reference', 'RF-002 target-missing']);
  });

  it('names promotions from pointer words', () => {
    const taken = new Set<string>();
    expect(promotionName('/paths/~1a~1{id}/get/responses/200/content/application~1json/schema/items', taken)).toBe(
      'AIdGetResponses200ApplicationJsonItem',
    );
    expect(promotionName('/components/schemas', taken)).toBe('Schema');
  });
});

describe('endpoints', () => {
  it('resolves path items, pushes path-level parameters and servers down and keeps path fields', () => {
    const input = doc(
      {
        '/a/{id}': {
          summary: 'A',
          'x-aspec-ignored': 1,
          'x-team': 't',
          servers: [{ url: 'https://s' }],
          parameters: [{ $ref: '#/components/parameters/Id' }, { name: 'q', in: 'query' }],
          get: {
            operationId: 'getA',
            parameters: [{ name: 'q', in: 'query', required: true }],
            responses: { '200': ok },
          },
          put: { responses: { '200': ok } },
        },
        '/ref': { $ref: '#/components/pathItems/P', description: 'own' },
        '/broken': { $ref: '#/components/pathItems/Missing' },
        '/scalar': 'x',
      },
      {
        parameters: { Id: { name: 'id', in: 'path', required: true } },
        pathItems: { P: { post: { responses: { '200': ok } } } },
      },
      { webhooks: { born: { post: { responses: { '200': ok } } } } },
    );
    const plan = planEndpoints(input, new Map());
    expect(
      plan.endpoints.map((endpoint) => `${endpoint.route.method} ${endpoint.operationId} ${endpoint.generated}`),
    ).toEqual(['GET getA false', 'PUT putA true', 'POST postRef true', 'POST postBorn true']);
    expect(plan.endpoints[1]?.route).toEqual({ kind: 'path', method: 'PUT', path: '/a/{id}' });
    const get = plan.endpoints[0]?.operation;
    expect(get?.['parameters']).toEqual([
      { name: 'q', in: 'query', required: true },
      { $ref: '#/components/parameters/Id' },
    ]);
    expect(get?.['servers']).toEqual([{ url: 'https://s' }]);
    expect(plan.pathFields).toEqual({ '/a/{id}': { summary: 'A', 'x-team': 't' }, '/ref': { description: 'own' } });
    expect(plan.findings.map((finding) => finding.rule)).toEqual(['IT-002']);
    expect(resolvePathItem(input, 'x')).toEqual({});
  });

  it('applies --operation-id and refuses duplicates, invalid ids and unknown routes', () => {
    const input = doc({
      '/a': {
        get: { operationId: 'same', responses: { '200': ok } },
        put: { operationId: 'SAME', responses: { '200': ok } },
      },
      '/b': { get: { operationId: '', responses: { '200': ok } } },
      '/c': { get: { operationId: 'x'.repeat(200), responses: { '200': ok } } },
    });
    expect(rules(stopped(() => planEndpoints(input, new Map([['DELETE /z', 'z']]))))).toEqual([
      'OA-002 duplicate',
      'OA-002 invalid-id',
      'OA-002 too-long',
      'OA-002 unknown-route',
    ]);
    const fixed = planEndpoints(
      doc({
        '/a': {
          get: { operationId: 'same', responses: { '200': ok } },
          put: { operationId: 'same', responses: { '200': ok } },
        },
      }),
      new Map([['PUT /a', 'putA']]),
    );
    expect(fixed.endpoints.map((endpoint) => endpoint.operationId)).toEqual(['same', 'putA']);
    expect(fixed.changes).toEqual([{ type: 'generated-operation-id', route: 'PUT /a', operationId: 'putA' }]);
  });
});

describe('links', () => {
  it('turns operationRefs into operationIds', () => {
    const input = doc({
      '/a': {
        get: {
          operationId: 'getA',
          responses: {
            '200': {
              description: 'ok',
              links: {
                Self: { operationRef: '#/paths/~1a/get' },
                Other: { operationRef: 'https://x/openapi.yaml#/paths/~1b/get' },
                Missing: { operationRef: '#/paths/~1z/get' },
              },
            },
          },
        },
      },
    });
    const result = convertLinks(input, planEndpoints(input, new Map()).endpoints);
    expect(getAtPointer(result.doc, '/paths/~1a/get/responses/200/links')).toEqual({
      Self: { operationId: 'getA' },
      Other: { operationRef: 'https://x/openapi.yaml#/paths/~1b/get' },
      Missing: { operationRef: '#/paths/~1z/get' },
    });
    expect(result.changes).toEqual([
      {
        type: 'conversion',
        rule: 'operation-ref',
        pointer: '/paths/~1a/get/responses/200/links/Self',
        value: { operationId: 'getA' },
      },
    ]);
  });
});

describe('error responses', () => {
  it('classifies statuses', () => {
    expect(isErrorStatus('404', ['200'])).toBe(true);
    expect(isErrorStatus('5XX', [])).toBe(true);
    expect(isErrorStatus('default', ['200', 'default'])).toBe(true);
    expect(isErrorStatus('default', ['default'])).toBe(false);
    expect(isErrorStatus('302', ['302'])).toBe(false);
  });

  it('collects response uses, callbacks included', () => {
    const callback = { cb: { '{$url}': { post: { responses: { '500': { $ref: '#/components/responses/E' } } } } } };
    const operation = {
      responses: { '200': { $ref: '#/components/responses/S' }, '400': { description: 'x' } },
      callbacks: callback,
    };
    const classes = responseClasses([operation, { callbacks: { bad: 1, x: { '{a}': 'scalar' } } }]);
    expect([...classes].map(([name, set]) => [name, [...set]])).toEqual([
      ['S', ['success']],
      ['E', ['error']],
    ]);
  });

  it('lifts inline schemas of error-only responses, one model per distinct schema', () => {
    const problem = { type: 'object', properties: { m: { type: 'string' } } };
    const input = doc(
      {},
      {
        schemas: { Problem: { type: 'string' } },
        responses: {
          Problem: {
            description: 'p',
            content: {
              'application/json': { schema: problem, examples: { One: { value: { m: 'x' } }, Bad: 1 } },
              'application/xml': { schema: problem },
              'text/plain': { schema: { type: 'string' } },
              'text/html': { schema: { $ref: '#/components/schemas/Problem' } },
              'image/png': 1,
            },
          },
          'not-found': { description: 'n', content: { 'application/json': { schema: { type: 'object' } } } },
          Used: { description: 'u', content: { 'application/json': { schema: { type: 'integer' } } } },
          Ref: { $ref: '#/components/responses/Used' },
          '---': { description: 'd', content: { 'application/json': { schema: { type: 'null' } } } },
        },
      },
    );
    const operations = [
      {
        responses: {
          '400': { $ref: '#/components/responses/Problem' },
          '404': { $ref: '#/components/responses/not-found' },
          '409': { $ref: '#/components/responses/---' },
          '200': { $ref: '#/components/responses/Used' },
          '500': { $ref: '#/components/responses/Ref' },
        },
      },
    ];
    const lifted = liftErrorResponses(input, operations);
    expect(lifted.lifted.map((item) => `${item.response} ${item.media} ${item.model}`)).toEqual([
      '--- application/json Error',
      'Problem application/json ProblemApplicationJson',
      'Problem application/xml ProblemApplicationJson',
      'Problem text/plain ProblemTextPlain',
      'not-found application/json NotFound',
    ]);
    expect(lifted.changes.map((change) => (change.type === 'promotion' ? change.name : ''))).toEqual([
      'Error',
      'ProblemApplicationJson',
      'ProblemTextPlain',
      'NotFound',
    ]);
    expect(getAtPointer(lifted.doc, '/components/responses/Problem/content/application~1json/examples/One')).toEqual({
      value: { m: 'x' },
      'x-aspec-init-example': 'ProblemApplicationJson',
    });
    expect(liftErrorResponses(doc({}), []).changes).toEqual([]);
  });
});

const ERROR_MODEL = { type: 'object', properties: { code: { type: 'string' } } };

function errorResponse(examples: JsonObject): JsonObject {
  return {
    description: 'e',
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' }, examples } },
  };
}

function errorUses(...names: string[]): JsonObject[] {
  return [
    { responses: objectFromEntries(names.map((name, i) => [`40${i}`, { $ref: `#/components/responses/${name}` }])) },
  ];
}

function exampleMarker(lifted: JsonObject, name: string, example: string): Json | undefined {
  const at = `/components/responses/${name}/content/application~1json/examples/${example}/x-aspec-init-example`;
  return getAtPointer(lifted, at);
}

describe('examples of shared error responses that reference a model', () => {
  it('marks them as standard examples of the referenced model', () => {
    const input = doc(
      {},
      {
        schemas: { Error: ERROR_MODEL },
        responses: {
          BadRequest: errorResponse({ Invalid: { value: { code: 'invalid' } }, Raw: 1 }),
          Conflict: errorResponse({ Invalid: { value: { code: 'invalid' } }, Taken: { value: { code: 'taken' } } }),
          Late: errorResponse({ Taken: { value: { code: 'other' } } }),
          Success: errorResponse({ Ok: { value: { code: 'ok' } } }),
          External: { description: 'x', content: { 'a/b': { schema: { $ref: 'other.yaml' }, examples: { A: {} } } } },
          Plain: { description: 'p', content: { 'text/plain': { examples: { A: { value: 'a' } } } } },
        },
      },
    );
    const operations = [
      ...errorUses('BadRequest', 'Conflict', 'Late', 'External', 'Plain'),
      { responses: { '200': { $ref: '#/components/responses/Success' } } },
    ];
    const lifted = liftErrorResponses(input, operations);
    expect(lifted.changes).toEqual([]);
    expect(lifted.lifted).toEqual([]);
    expect(exampleMarker(lifted.doc, 'BadRequest', 'Invalid')).toBe('Error');
    expect(getAtPointer(lifted.doc, '/components/responses/BadRequest/content/application~1json/examples/Raw')).toBe(1);
    expect([exampleMarker(lifted.doc, 'Conflict', 'Invalid'), exampleMarker(lifted.doc, 'Conflict', 'Taken')]).toEqual([
      'Error',
      'Error',
    ]);
    // responses in code-point order: the same example name with another value stays per endpoint
    expect(exampleMarker(lifted.doc, 'Late', 'Taken')).toBeUndefined();
    expect(exampleMarker(lifted.doc, 'Success', 'Ok')).toBeUndefined();
    expect(getAtPointer(lifted.doc, '/components/responses/External/content/a~1b/examples/A')).toEqual({});
    expect(getAtPointer(lifted.doc, '/components/responses/Plain/content/text~1plain/examples/A')).toEqual({
      value: 'a',
    });
  });

  it('places them in examples/<Model>.yaml in both modes', () => {
    const input = doc(
      {
        '/a': { get: { responses: { '200': ok, '400': { $ref: '#/components/responses/BadRequest' } } } },
        '/b': { get: { responses: { '200': ok, '400': { $ref: '#/components/responses/BadRequest' } } } },
      },
      {
        schemas: { Error: ERROR_MODEL },
        responses: { BadRequest: errorResponse({ Invalid: { value: { code: 'invalid' } } }) },
      },
    );
    for (const mode of ['shared', 'isolated'] as const) {
      const plan = planImport(input, { ...OPTIONS, mode });
      expect([...plan.files.keys()].filter((path) => path.includes('xamples'))).toEqual(['examples/Error.yaml']);
      expect(
        getAtPointer(
          plan.files.get('api/a/getA.yaml')?.value ?? {},
          '/responses/400/content/application~1json/examples',
        ),
      ).toEqual({
        Invalid: { $ref: '../../examples/Error.yaml#/v1.0/Invalid' },
      });
    }
  });
});

describe('inlining non-schema components', () => {
  it('inlines references with sibling overrides and marks responses', () => {
    const input = doc(
      {},
      {
        responses: { R: { description: 'r', headers: { H: { $ref: '#/components/headers/H' } } } },
        headers: { H: { schema: { $ref: '#/components/schemas/S' } } },
        examples: { E: 'scalar' },
        callbacks: { C: { '{$url}': { post: { responses: { '200': { $ref: '#/components/responses/R' } } } } } },
      },
    );
    const operation: JsonObject = {
      responses: { '200': { $ref: '#/components/responses/R', description: 'own' }, '400': { $ref: '#/nope' } },
      callbacks: { cb: { $ref: '#/components/callbacks/C' } },
      requestBody: { content: { 'a/b': { examples: { e: { $ref: '#/components/examples/E' } } } } },
      'x-extension': { $ref: '#/kept' },
    };
    const result = inlineComponents(input, operation);
    expect(result.value['responses']).toEqual({
      '200': {
        'x-aspec-response': 'R',
        description: 'own',
        headers: { H: { schema: { $ref: '#/components/schemas/S' } } },
      },
      '400': { $ref: '#/nope' },
    });
    expect(getAtPointer(result.value, '/requestBody/content/a~1b/examples/e')).toBe('scalar');
    expect(getAtPointer(result.value, '/callbacks/cb/{$url}/post/responses/200/x-aspec-response')).toBe('R');
    expect(result.value['x-extension']).toEqual({ $ref: '#/kept' });
    expect([...result.used].sort()).toEqual([
      '/components/callbacks/C',
      '/components/examples/E',
      '/components/headers/H',
      '/components/responses/R',
    ]);
    expect(result.broken).toEqual([{ pointer: '/responses/400', ref: '#/nope' }]);
  });

  it('stops following reference loops and keeps a non-object root', () => {
    const input = doc(
      {},
      { parameters: { A: { $ref: '#/components/parameters/B' }, B: { $ref: '#/components/parameters/A' } } },
    );
    const result = inlineComponents(input, { parameters: [{ $ref: '#/components/parameters/A' }] });
    expect(result.broken).toHaveLength(1);
    const scalar = inlineComponents(
      doc({}, { pathItems: { P: 'x' } }),
      { $ref: '#/components/pathItems/P' },
      'PathItem',
    );
    expect(scalar.value).toEqual({ $ref: '#/components/pathItems/P' });
    expect(inlineComponents(doc({}), { $ref: 'external.yaml' }).broken).toEqual([
      { pointer: '', ref: 'external.yaml' },
    ]);
  });
});

describe('the schema graph and placement', () => {
  const schemas: JsonObject = {
    Id: { type: 'string', format: 'uuid' },
    Status: { type: 'string', enum: ['a'] },
    Money: { type: 'object', properties: { id: { $ref: '#/components/schemas/Id' } } },
    Order: {
      properties: { total: { $ref: '#/components/schemas/Money' }, status: { $ref: '#/components/schemas/Status' } },
    },
    Err: { properties: { detail: { $ref: '#/components/schemas/Detail' } } },
    Detail: { type: 'object' },
    Mixed: { properties: { money: { $ref: '#/components/schemas/Money' } } },
    Node: { properties: { children: { items: { $ref: '#/components/schemas/Node' } } } },
    Pet: {
      oneOf: [{ $ref: '#/components/schemas/Cat' }],
      discriminator: { propertyName: 'k', mapping: { c: '#/components/schemas/Cat' } },
    },
    Cat: { type: 'object' },
    Body: { type: 'integer' },
    Lonely: { type: 'object' },
    Bool: true,
    Unknown: { $ref: '#/components/schemas/Gone' },
  };
  const endpoints = [
    {
      operationId: 'getOrder',
      content: {
        parameters: [{ name: 'id', in: 'path', schema: { $ref: '#/components/schemas/Id' } }],
        responses: {
          '200': body({ $ref: '#/components/schemas/Order' }),
          '400': body({ $ref: '#/components/schemas/Err' }),
          '500': body({ $ref: '#/components/schemas/Mixed' }),
        },
      },
    },
    {
      operationId: 'postOrder',
      content: {
        requestBody: body({ $ref: '#/components/schemas/Body' }),
        responses: {
          '200': body({ $ref: '#/components/schemas/Order' }),
          '201': body({ $ref: '#/components/schemas/Pet' }),
        },
        callbacks: { cb: { '{$u}': { post: { requestBody: body({ $ref: '#/components/schemas/Node' }) } } } },
      },
    },
    { operationId: 'getNode', content: { responses: { '200': body({ $ref: '#/components/schemas/Node' }) } } },
  ];
  const graph = buildSchemaGraph(schemas, endpoints);

  it('computes edges, uses, reach, classes, recursion and mapping targets', () => {
    expect(graph.edges.get('Order')).toEqual(['Money', 'Status']);
    expect(graph.edges.get('Unknown')).toEqual([]);
    expect(graph.recursive).toEqual(new Set(['Node']));
    expect(graph.mappingTargets).toEqual(new Set(['Cat']));
    expect([...(graph.reach.get('Money') ?? [])]).toEqual(['getOrder', 'postOrder']);
    expect(graph.uses.get('postOrder')?.find((use) => use.component === 'Body')).toMatchObject({
      use: 'request',
      root: true,
    });
    expect(graph.uses.get('postOrder')?.find((use) => use.component === 'Node')).toMatchObject({
      use: 'request',
      root: true,
    });
    expect(closureOf('Order', graph.edges)).toEqual(new Set(['Order', 'Money', 'Status', 'Id']));
  });

  it('classifies schema positions', () => {
    const operation = { responses: { '200': ok, default: ok } };
    expect(useClassAt(operation, '/responses/default/content/a~1b/schema')).toBe('error');
    expect(useClassAt(operation, '/responses/200/content/a~1b/schema')).toBe('success');
    expect(useClassAt(operation, '/parameters/0/schema')).toBe('parameter');
    expect(useClassAt(operation, '/responses')).toBe('parameter');
    expect(useClassAt(operation, '/callbacks/x/y/post/requestBody')).toBe('request');
  });

  function place(overrides: Partial<PlacementInput>): Map<string, string> {
    const plan = placeSchemas({ graph, schemas, mode: 'shared', localTypes: false, forced: new Set(), ...overrides });
    return new Map(plan.records.map((record) => [record.component, `${record.kind} (${record.reason})`]));
  }

  it('places by rules in shared mode', () => {
    const kinds = place({});
    expect(kinds.get('Id')).toBe('type (simple type)');
    expect(kinds.get('Status')).toBe('type (enum)');
    expect(kinds.get('Err')).toBe('error (error responses only)');
    expect(kinds.get('Detail')).toBe('error (error responses only)');
    expect(kinds.get('Mixed')).toBe('error (error responses only)');
    expect(kinds.get('Money')).toBe('shared (two or more users)');
    expect(kinds.get('Order')).toBe('shared (two or more users)');
    expect(kinds.get('Node')).toBe('shared (recursive)');
    expect(kinds.get('Cat')).toBe('shared (discriminator mapping target)');
    expect(kinds.get('Pet')).toBe('inline (one user)');
    expect(kinds.get('Body')).toBe('inline (one user)');
    expect(kinds.get('Lonely')).toBe('public (unreached)');
    expect(place({ forced: new Set(['Pet']) }).get('Pet')).toBe('shared (reference siblings)');
  });

  it('places by rules in isolated mode, demoting error models that reference business schemas', () => {
    const kinds = place({ mode: 'isolated' });
    expect(kinds.get('Mixed')).toBe('inline (demoted, references Money)');
    expect(kinds.get('Err')).toBe('error (error responses only)');
    expect(kinds.get('Money')).toBe('inline (copied into every reaching endpoint)');
    expect(kinds.get('Node')).toBe('per-endpoint (recursive)');
    expect(kinds.get('Body')).toBe('inline (simple type used as a body root)');
  });

  it('inlines local types with --local-types', () => {
    const local = place({ mode: 'isolated', localTypes: true });
    expect(local.get('Status')).toBe('type (enum)');
    const one = buildSchemaGraph(schemas, endpoints.slice(0, 1));
    const plan = placeSchemas({ graph: one, schemas, mode: 'isolated', localTypes: true, forced: new Set() });
    const kinds = new Map(plan.records.map((record) => [record.component, record.reason]));
    expect(kinds.get('Status')).toBe('local type');
    expect(kinds.get('Id')).toBe('local type');
  });

  it('counts users after inlining', () => {
    const decisions = new Map([
      ['Order', { kind: 'inline' as const, reason: '' }],
      ['Money', { kind: 'shared' as const, reason: '' }],
    ]);
    const input = { graph, schemas, mode: 'shared' as const, localTypes: false, forced: new Set<string>() };
    const users = countUsers(input, decisions);
    expect([...(users.get('Money') ?? [])].sort()).toEqual(['getOrder', 'postOrder']);
  });
});

describe('planImport', () => {
  it('reports unused non-schema components unless dropped, counting path item references as uses', () => {
    const input = doc(
      { '/a': { $ref: '#/components/pathItems/P' } },
      { pathItems: { P: { get: { responses: { '200': ok } } } }, parameters: { Unused: { name: 'u', in: 'query' } } },
      { webhooks: { w: { $ref: '#/components/pathItems/P' } } },
    );
    expect(rules(stopped(() => planImport(input, OPTIONS)))).toEqual(['IT-001 unused']);
    const plan = planImport(input, { ...OPTIONS, dropUnused: true });
    expect(plan.changes).toContainEqual({ type: 'removal', kind: 'parameters', component: 'Unused' });
  });

  it('stops on broken references in endpoints and unknown --name-map names', () => {
    const broken = doc({
      '/a': { get: { parameters: [{ $ref: '#/components/parameters/Nope' }], responses: { '200': ok } } },
    });
    expect(rules(stopped(() => planImport(broken, OPTIONS)))).toEqual(['RF-002 target-missing']);
    expect(rules(stopped(() => planImport(doc({}), { ...OPTIONS, nameMap: new Map([['X', 'Y']]) })))).toEqual([
      'IN-006 invalid-option',
    ]);
  });

  it('stops on an entity catalog schema whose name the input already declares, ignoring ASCII case', () => {
    const input = doc({ '/a': { get: { responses: { '200': ok } } } }, { schemas: { petentity: { type: 'object' } } });
    const catalog = { schemas: { PetEntity: { type: 'object' } }, entities: new Set(['PetEntity']) };
    const findings = stopped(() => planImport(input, { ...OPTIONS, catalog }));
    expect(rules(findings)).toEqual(['IN-006 invalid-option']);
    expect(findings[0]?.actual).toBe('Entity catalog schema already exists: PetEntity');
  });

  it('keeps aliases and required reference targets as files', () => {
    const input = doc(
      {
        '/a': {
          get: {
            responses: {
              '200': body({ $ref: '#/components/schemas/Alias' }),
              '201': body({ $ref: '#/components/schemas/B', description: 'other' }),
              '202': body({ $ref: '#/components/schemas/Free' }),
              '203': body({ $ref: '#/components/schemas/M', title: 't' }),
            },
          },
        },
      },
      {
        schemas: {
          Alias: { $ref: '#/components/schemas/B' },
          B: { type: 'object', description: 'b' },
          Free: true,
          M: { type: 'object' },
        },
      },
    );
    const plan = planImport(input, OPTIONS);
    const kinds = new Map(plan.placement.records.map((record) => [record.component, record.kind]));
    expect(kinds).toEqual(
      new Map([
        ['Alias', 'shared'],
        ['B', 'inline'],
        ['Free', 'shared'],
        ['M', 'inline'],
      ]),
    );
  });
});
