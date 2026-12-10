import { describe, expect, it } from 'vite-plus/test';
import { getAtPointer, type Json, type JsonObject } from '../../../src/util/index.ts';
import { planEndpoints } from '../../../src/init/plan/endpoints.ts';
import { liftErrorResponses } from '../../../src/init/plan/errors.ts';
import { buildSchemaGraph, useClassAt } from '../../../src/init/plan/graph.ts';
import { inlineComponents } from '../../../src/init/plan/inline.ts';
import { renameSchemas } from '../../../src/init/plan/names.ts';
import { planImport, type PlanOptions } from '../../../src/init/plan/plan.ts';
import { promoteTargets, promotionName } from '../../../src/init/plan/promote.ts';
import { SCHEMA, rewriteNodeRefs, transform } from '../../../src/init/plan/walk.ts';

const ok = { description: 'ok' };
const bare = { openapi: '3.1.0', info: { title: 'T', version: '1' } };

function doc(paths: JsonObject, components: JsonObject = {}): JsonObject {
  return { ...bare, paths, components };
}

function body(schema: Json): JsonObject {
  return { content: { 'application/json': { schema } } };
}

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

describe('planning edge cases', () => {
  it('handles documents without components or paths', () => {
    const webhooks = { ...bare, webhooks: { w: { post: { responses: { '200': ok } } } } };
    expect(planEndpoints(webhooks, new Map()).pathFields).toEqual({});
    expect(liftErrorResponses(bare, []).changes).toEqual([]);
    expect(renameSchemas(bare, new Map()).changes).toEqual([]);
    const plan = planImport({ ...bare, paths: { '/a': { get: { responses: { '200': ok } } } } }, OPTIONS);
    expect(plan.endpoints).toHaveLength(1);
    const target = '#/paths/~1a/get/responses/200/content/application~1json/schema';
    const promoted = promoteTargets({
      ...bare,
      paths: { '/a': { get: { responses: { '200': body({ type: 'string' }), '201': body({ $ref: target }) } } } },
    });
    expect(Object.keys(getAtPointer(promoted.doc, '/components/schemas') ?? {})).toEqual([
      'AGetResponses200ApplicationJson',
    ]);
  });

  it('keys parameters that are not objects, and names lifted models past taken names', () => {
    const plan = planEndpoints(
      doc({ '/a': { parameters: [1], get: { parameters: [2], responses: { '200': ok } } } }),
      new Map(),
    );
    expect(plan.endpoints[0]?.operation['parameters']).toEqual([2]);
    const input = doc(
      {},
      {
        schemas: { E: {}, EResponse: {} },
        responses: { E: { description: 'e', content: { 'a/b': { schema: { type: 'object' } } } } },
      },
    );
    const lifted = liftErrorResponses(input, [{ responses: { '400': { $ref: '#/components/responses/E' } } }]);
    expect(lifted.lifted.map((item) => item.model)).toEqual(['EResponse2']);
  });

  it('classifies malformed pointers and operations without responses', () => {
    expect(useClassAt({}, 'not-a-pointer')).toBe('parameter');
    expect(useClassAt({}, '/responses/400/content/a~1b/schema')).toBe('error');
    expect(promotionName('not-a-pointer', new Set())).toBe('Schema');
  });

  it('records discriminator mapping uses of endpoints and inlines non-component targets', () => {
    const owner = {
      oneOf: [{ $ref: '#/components/schemas/A' }],
      discriminator: { propertyName: 'k', mapping: { a: '#/components/schemas/A' } },
    };
    const graph = buildSchemaGraph({ A: {} }, [{ operationId: 'op', content: { requestBody: body(owner) } }]);
    expect(graph.mappingTargets).toEqual(new Set(['A']));
    const input = doc({ '/a': { get: { parameters: [{ name: 'p', in: 'query' }], responses: { '200': ok } } } });
    const inlined = inlineComponents(input, { parameters: [{ $ref: '#/paths/~1a/get/parameters/0' }] });
    expect(inlined.value['parameters']).toEqual([{ name: 'p', in: 'query' }]);
    expect(inlined.used.size).toBe(0);
  });

  it('renames only internal component schema references', () => {
    const refs = [{ $ref: 'x.yaml' }, { $ref: '#/paths/~1b' }, { $ref: '#/components/schemas/B' }];
    const input = doc(
      { '/a': { get: { responses: { '200': body({ anyOf: refs }) } } } },
      { schemas: { 'A a': { type: 'string' }, B: { type: 'string' } } },
    );
    const renamed = renameSchemas(input, new Map());
    expect(getAtPointer(renamed.doc, '/paths/~1a/get/responses/200/content/application~1json/schema/anyOf')).toEqual(
      refs,
    );
  });

  it('keeps references to unknown components and non-string mapping values', () => {
    const input = doc({
      '/a': { get: { responses: { '200': body({ $ref: '#/components/schemas/Gone', title: 't' }) } } },
    });
    expect(planImport(input, OPTIONS).placement.records).toEqual([]);
    expect(rewriteNodeRefs({ discriminator: { mapping: { a: 1, b: '#/x' } } }, () => 'y')).toEqual({
      discriminator: { mapping: { a: 1, b: 'y' } },
    });
    expect(transform({ discriminator: {} }, SCHEMA, (node) => node)).toEqual({ discriminator: {} });
  });
});
