import { describe, expect, it } from 'vite-plus/test';
import { json } from '../support/json.ts';
import { getAtPointer, type Json, type JsonObject } from '../../src/util/index.ts';
import type { MergeIssue } from 'allof-merge';
import { issuePointer, mapIssue } from '../../src/compose/merge.ts';
import {
  BD_RULES,
  checkComposition,
  componentName,
  componentReference,
  composeFindings,
  dropExclusions,
  filterByPosition,
  flattenedHierarchies,
  generatorForm,
  isExcluded,
  mapSchemas,
  mergeDocument,
  referencedComponents,
  withoutProperties,
} from '../../src/compose/index.ts';

function api(schemas: JsonObject, paths: JsonObject = {}): JsonObject {
  return { openapi: '3.1.0', info: { title: 't', version: '1' }, paths, components: { schemas } };
}

const ref = (name: string): JsonObject => ({ $ref: componentReference(name) });

const BASE: JsonObject = {
  type: 'object',
  properties: {
    id: { type: 'string', readOnly: true },
    name: { type: 'string' },
    secret: { type: 'string', writeOnly: true },
  },
};

const libraryIssue = (extra: Partial<MergeIssue>): MergeIssue => ({
  code: 'unsatisfiable',
  severity: 'error',
  category: 'contradiction',
  message: 'm',
  path: ['components', 'schemas', 'A'],
  ...extra,
});

const operation = (requestSchema: JsonObject, responseSchema: JsonObject): JsonObject => ({
  '/items': {
    post: {
      requestBody: { content: { 'application/json': { schema: requestSchema } } },
      responses: { '200': { description: 'ok', content: { 'application/json': { schema: responseSchema } } } },
    },
  },
});

/** A conditional schema (built from JSON so no object literal has a `then` member). */
function conditional(value: number, contains = false): Json {
  return json(`{"if":{"const":${value}},"then":{}${contains ? `,"contains":{"const":${value}}` : ''}}`);
}

describe('walk', () => {
  it('names and builds component references', () => {
    expect(componentName('#/components/schemas/A%20B')).toBe('A B');
    expect(componentName('#/components/schemas/A~1B')).toBe('A/B');
    expect(componentName('#/components/schemas/A/properties')).toBeUndefined();
    expect(componentName('#/components/schemas/%E0%A4%A')).toBeUndefined();
    expect(componentName('#/components/responses/A')).toBeUndefined();
    expect(componentName(1)).toBeUndefined();
    expect(componentReference('A B')).toBe('#/components/schemas/A%20B');
    expect(componentReference('A/B')).toBe('#/components/schemas/A~1B');
  });

  it('collects references and mapping values', () => {
    const value: Json = {
      allOf: [ref('A'), { properties: { b: ref('B') } }],
      discriminator: { propertyName: 'k', mapping: { c: '#/components/schemas/C', d: 'x' } },
      description: '#/components/schemas/D',
    };
    expect([...referencedComponents(value)].sort()).toEqual(['A', 'B', 'C']);
  });

  it('visits schemas with their direction and branch flag', () => {
    const doc = api(
      { Pet: { oneOf: [{ type: 'string' }] } },
      {
        '/a': {
          parameters: [{ name: 'p', in: 'query', schema: { type: 'string' } }],
          post: {
            requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
            responses: {
              '200': {
                description: 'ok',
                headers: { H: { schema: { type: 'string' } } },
                content: { 'application/json': { schema: { type: 'object' } } },
              },
            },
            callbacks: {
              cb: {
                '{$url}': {
                  post: {
                    requestBody: { content: { 'application/json': { schema: { type: 'integer' } } } },
                    responses: {
                      '200': { description: 'ok', content: { 'application/json': { schema: { type: 'boolean' } } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    );
    const seen: string[] = [];
    mapSchemas(doc, (schema, site) => {
      seen.push(`${site.pointer} ${site.direction ?? '-'} ${site.branch}`);
      return schema;
    });
    expect(seen).toEqual([
      '/paths/~1a/parameters/0/schema request false',
      '/paths/~1a/post/requestBody/content/application~1json/schema request false',
      '/paths/~1a/post/responses/200/headers/H/schema response false',
      '/paths/~1a/post/responses/200/content/application~1json/schema response false',
      '/paths/~1a/post/callbacks/cb/{$url}/post/requestBody/content/application~1json/schema response false',
      '/paths/~1a/post/callbacks/cb/{$url}/post/responses/200/content/application~1json/schema request false',
      '/components/schemas/Pet/oneOf/0 - true',
      '/components/schemas/Pet - false',
    ]);
  });
  it('swaps the directions of webhooks, whose requests the provider writes, as of callbacks', () => {
    const doc: JsonObject = {
      ...api({}),
      webhooks: {
        petCreated: {
          post: {
            requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
            responses: {
              '200': { description: 'ok', content: { 'application/json': { schema: { type: 'string' } } } },
            },
          },
        },
      },
    };
    const seen: string[] = [];
    mapSchemas(doc, (schema, site) => {
      seen.push(`${site.pointer} ${site.direction ?? '-'}`);
      return schema;
    });
    expect(seen).toEqual([
      '/webhooks/petCreated/post/requestBody/content/application~1json/schema response',
      '/webhooks/petCreated/post/responses/200/content/application~1json/schema request',
    ]);
  });
});

describe('mergeDocument', () => {
  it('merges projections and distributes exclusions into branches', () => {
    const doc = api({
      Base: { type: 'object', properties: { id: { type: 'string' }, n: { type: 'integer', maximum: 9 } } },
      View: { ...ref('Base'), required: ['n'], properties: { id: false, n: { maximum: 5 } } },
      Poly: { oneOf: [{ type: 'object', properties: { x: { type: 'string' } } }, { type: 'object' }] },
      Narrow: { ...ref('Poly'), properties: { x: false } },
    });
    const merged = mergeDocument(doc);
    expect(merged.issues).toEqual([]);
    expect(getAtPointer(merged.document, '/components/schemas/View')).toEqual({
      type: 'object',
      properties: { id: false, n: { type: 'integer', maximum: 5 } },
      required: ['n'],
    });
    expect(getAtPointer(merged.document, '/components/schemas/Narrow/oneOf/1/properties/x')).toBe(false);
  });

  it('keeps the annotations of a discriminated union of references on the union, its branches references', () => {
    const card = { type: 'object', properties: { kind: { type: 'string' } } };
    const union = (extra: JsonObject): JsonObject => ({
      ...extra,
      discriminator: { propertyName: 'kind' },
      oneOf: [ref('Card'), ref('Bank')],
    });
    const doc = api({
      Card: card,
      Bank: card,
      Payment: union({ description: 'A payment', 'x-note': 'n', $comment: 'c' }),
      Bare: union({}),
      Tight: union({ description: 'kept per branch', required: ['kind'] }),
      Any: { description: 'any', discriminator: { propertyName: 'kind' }, anyOf: [ref('Card')] },
      Inline: { description: 'inline branch', discriminator: { propertyName: 'kind' }, oneOf: [card] },
      Both: {
        description: 'two unions',
        discriminator: { propertyName: 'kind' },
        oneOf: [ref('Card')],
        anyOf: [ref('Bank')],
      },
    });
    const parameter = { name: 'p', in: 'query', schema: union({ title: 'in a list' }) };
    const merged = mergeDocument({
      ...doc,
      paths: { '/a': { get: { parameters: [{ name: 'q', in: 'query' }, parameter] } } },
    });
    expect(getAtPointer(merged.document, '/paths/~1a/get/parameters/1/schema')).toEqual(union({ title: 'in a list' }));
    const schema = (name: string): Json | undefined => getAtPointer(merged.document, `/components/schemas/${name}`);
    expect(schema('Payment')).toEqual(union({ description: 'A payment', 'x-note': 'n', $comment: 'c' }));
    expect(schema('Bare')).toEqual(union({}));
    expect(schema('Any')).toEqual({
      description: 'any',
      discriminator: { propertyName: 'kind' },
      anyOf: [ref('Card')],
    });
    // a validation sibling, inline branches or two unions: the library distributes the siblings as before
    expect(getAtPointer(merged.document, '/components/schemas/Tight/oneOf/0/description')).toBe('kept per branch');
    expect(getAtPointer(merged.document, '/components/schemas/Inline/oneOf/0/description')).toBe('inline branch');
    expect(getAtPointer(merged.document, '/components/schemas/Both/description')).toBeUndefined();
  });

  it('distributes held annotations as before when the merge moves the union', () => {
    const card = { type: 'object', properties: { kind: { type: 'string' } } };
    const moved = { description: 'moved', discriminator: { propertyName: 'kind' }, oneOf: [ref('Card')] };
    const merged = mergeDocument(api({ Card: card, Wrapped: { allOf: [moved, { title: 'wrapper' }] } }));
    expect(getAtPointer(merged.document, '/components/schemas/Wrapped/allOf')).toBeUndefined();
    expect(getAtPointer(merged.document, '/components/schemas/Wrapped/oneOf/0/description')).toBe('moved');
  });

  it('maps library issues to BD-001 and BD-003', () => {
    const doc = api({
      Bad: { allOf: [{ type: 'string' }, { type: 'integer' }] },
      Kept: {
        allOf: [conditional(1), conditional(2)],
      },
      Broken: { allOf: [{ $ref: '#/components/schemas/Missing' }, { type: 'object' }] },
      Branches: { type: 'string', oneOf: [{ type: 'integer' }, { type: 'boolean' }] },
    });
    const { issues } = mergeDocument(doc);
    expect(issues.map((issue) => [issue.pointer, issue.rule, issue.template, issue.code])).toEqual([
      ['/components/schemas/Bad', 'BD-001', 'unsatisfiable', 'unsatisfiable'],
      ['/components/schemas/Branches/oneOf', 'BD-001', 'combinator', 'unsatisfiable-combinator'],
      ['/components/schemas/Broken', 'BD-003', 'unresolved', 'broken-ref'],
      ['/components/schemas/Kept', 'BD-003', 'kept', 'conditional-kept'],
    ]);
    expect(issues[0]).toMatchObject({ reason: 'type', keyword: 'type' });
  });

  it('reports BD findings at the located tree position', () => {
    const doc = api({ Bad: { allOf: [{ type: 'string' }, { type: 'integer' }] } });
    const findings = checkComposition(doc, (pointer) =>
      pointer === '/components/schemas/Bad'
        ? {
            file: 'schemas/Bad.yaml',
            pointer: '/v1.0',
            range: { startLine: 2, startColumn: 1, endLine: 3, endColumn: 1 },
          }
        : undefined,
    );
    expect(findings.map((finding) => [finding.rule, finding.location.file, finding.message.text])).toEqual([
      [
        'BD-001',
        'schemas/Bad.yaml',
        'The members of this composition contradict each other (type); the merged schema accepts nothing.',
      ],
    ]);
    const unlocated = composeFindings({
      issues: [{ rule: 'BD-003', template: 'limit', code: 'max-depth', pointer: '/x' }],
      hierarchies: [{ parent: 'Pet', children: ['Cat'] }],
      locate: (pointer) => (pointer === '/x' ? undefined : { file: 'schemas/Pet.yaml', pointer: '/v1.0' }),
    });
    expect(unlocated.map((finding) => [finding.rule, finding.location.pointer, finding.level])).toEqual([
      ['BD-003', '/x', 'E'],
      ['BD-002', '/v1.0', 'W'],
    ]);
    expect(BD_RULES.map((rule) => rule.id)).toEqual(['BD-001', 'BD-002', 'BD-003', 'BD-004', 'BD-005', 'BD-006']);
  });

  it('keeps library words only', () => {
    const doc = api({ Bad: { type: 'string', pattern: '(', allOf: [{ pattern: 'a' }] } });
    const { issues } = mergeDocument(doc);
    expect(issues.every((issue) => /^[a-z][a-z0-9-]*$/.test(issue.code))).toBe(true);
  });
});

describe('issue mapping', () => {
  it('locates issues by source pointer or output path', () => {
    expect(issuePointer(libraryIssue({ sourcePointer: '#/components/schemas/A%20B' }))).toBe('/components/schemas/A B');
    expect(issuePointer(libraryIssue({ sourcePointer: '#anchor' }))).toBe('/components/schemas/A');
    expect(issuePointer(libraryIssue({ sourcePointer: '#/%E0%A4%A' }))).toBe('/components/schemas/A');
    expect(issuePointer(libraryIssue({}))).toBe('/components/schemas/A');
  });

  it('maps categories and sanitizes words', () => {
    expect(mapIssue(libraryIssue({ category: 'removed', code: 'branch-removed' }))).toBeUndefined();
    expect(mapIssue(libraryIssue({ category: 'kept', code: 'tuple-kept' }))).toEqual({
      rule: 'BD-003',
      template: 'kept',
      code: 'tuple-kept',
      pointer: '/components/schemas/A',
    });
    expect(
      mapIssue(libraryIssue({ category: 'limit', code: 'max-depth', keyword: 'Not A Word', reason: 'x y' })),
    ).toEqual({
      rule: 'BD-003',
      template: 'limit',
      code: 'max-depth',
      pointer: '/components/schemas/A',
      keyword: 'other',
      reason: 'other',
    });
  });

  it('drops equivalent removals and orders issues at one pointer', () => {
    const removed = mergeDocument(api({ A: { type: 'string', oneOf: [{ type: 'integer' }, { type: 'string' }] } }));
    expect(removed.issues).toEqual([]);
    const both = mergeDocument(
      api({
        K: {
          allOf: [conditional(1, true), conditional(2, true)],
        },
      }),
    );
    expect(both.issues.map((item) => item.code)).toEqual(['conditional-kept', 'contains-kept']);
  });
});

describe('flattenedHierarchies', () => {
  it('lists components that extend a discriminator parent', () => {
    const doc = api({
      Pet: { type: 'object', discriminator: { propertyName: 'kind' } },
      Cat: { allOf: [ref('Pet'), { properties: { meow: { type: 'boolean' } } }] },
      Dog: { allOf: [ref('Pet')] },
      Plain: { type: 'object', discriminator: { propertyName: 'k' } },
      Other: { allOf: [{ type: 'object' }, 'x'] },
      Scalar: 1,
    });
    expect(flattenedHierarchies(doc)).toEqual([{ parent: 'Pet', children: ['Cat', 'Dog'] }]);
    expect(flattenedHierarchies({ openapi: '3.1.0' })).toEqual([]);
  });
});

describe('projection normalization', () => {
  it('writes projections as allOf for generators', () => {
    const doc = api({
      Base: BASE,
      View: { ...ref('Base'), required: ['name'], properties: { id: false } },
      Alias: ref('Base'),
    });
    const out = generatorForm(doc);
    expect(getAtPointer(out, '/components/schemas/View')).toEqual({
      allOf: [ref('Base'), { required: ['name'], properties: { id: false } }],
    });
    expect(getAtPointer(out, '/components/schemas/Alias')).toEqual(ref('Base'));
  });

  it('only drops exclusions that a closed object continues to prohibit', () => {
    const doc = api({
      View: {
        type: 'object',
        additionalProperties: false,
        required: ['name'],
        properties: { id: false, name: { type: 'string' } },
      },
      Only: { type: 'object', properties: { id: { not: {} } } },
      Poly: { oneOf: [{ type: 'object', properties: { x: false } }] },
      Plain: { type: 'object', properties: { x: { type: 'string' } } },
    });
    const out = dropExclusions(doc);
    expect(getAtPointer(out, '/components/schemas/View')).toEqual({
      type: 'object',
      additionalProperties: false,
      required: ['name'],
      properties: { name: { type: 'string' } },
    });
    expect(getAtPointer(out, '/components/schemas/Only/properties/id')).toEqual({ not: {} });
    expect(getAtPointer(out, '/components/schemas/Poly/oneOf/0/properties/x')).toBe(false);
    expect(isExcluded({ not: true })).toBe(true);
    expect(isExcluded({ not: { type: 'string' } })).toBe(false);
    expect(isExcluded({ type: 'string', not: {} })).toBe(false);
    expect(isExcluded(true)).toBe(false);
  });

  it('keeps an exclusion of a required property and drops a required list that ends up empty', () => {
    const required = { type: 'object', additionalProperties: false, required: ['id'], properties: { id: false } };
    const empty = { type: 'object', additionalProperties: false, required: [], properties: { id: false, n: {} } };
    const out = dropExclusions(api({ Required: required, Empty: empty }));
    expect(getAtPointer(out, '/components/schemas/Required')).toEqual(required);
    expect(getAtPointer(out, '/components/schemas/Empty')).toEqual({
      type: 'object',
      additionalProperties: false,
      properties: { n: {} },
    });
    expect(withoutProperties({ required: ['a', 'b', 7], properties: { a: {}, b: {} } }, new Set(['a', 'b']))).toEqual({
      required: [7],
      properties: {},
    });
    expect(withoutProperties({ required: ['a'], properties: { a: {}, b: {} } }, new Set(['a']))).toEqual({
      properties: { b: {} },
    });
  });
});

describe('filterByPosition', () => {
  it('splits a component used in both directions', () => {
    const doc = api(
      {
        Item: { ...BASE, required: ['id', 'name'] },
        ItemRequest: { type: 'string' },
        List: { type: 'array', items: ref('Item') },
        Pick: {
          oneOf: [ref('Item')],
          discriminator: { propertyName: 'k', mapping: { a: '#/components/schemas/Item' } },
        },
        Unused: BASE,
        Plain: { type: 'string' },
      },
      operation(ref('List'), { type: 'object', properties: { list: ref('List'), pick: ref('Pick') } }),
    );
    const { document, splits } = filterByPosition(doc);
    expect([...splits]).toEqual([
      ['Item', { request: 'ItemRequest2', response: 'ItemResponse' }],
      ['List', { request: 'ListRequest', response: 'ListResponse' }],
    ]);
    expect(getAtPointer(document, '/components/schemas/ItemRequest2')).toEqual({
      type: 'object',
      properties: { name: { type: 'string' }, secret: { type: 'string', writeOnly: true } },
      required: ['name'],
    });
    expect(getAtPointer(document, '/components/schemas/ItemResponse/properties/secret')).toBeUndefined();
    expect(getAtPointer(document, '/components/schemas/ListRequest/items')).toEqual(ref('ItemRequest2'));
    expect(getAtPointer(document, '/components/schemas/Pick')).toEqual({
      oneOf: [ref('ItemResponse')],
      discriminator: { propertyName: 'k', mapping: { a: '#/components/schemas/ItemResponse' } },
    });
    expect(getAtPointer(document, '/components/schemas/Unused')).toEqual(BASE);
    expect(getAtPointer(document, '/components/schemas/Item')).toBeUndefined();
    expect(getAtPointer(document, '/paths/~1items/post/requestBody/content/application~1json/schema')).toEqual(
      ref('ListRequest'),
    );
  });

  it('filters single-direction components and inline schemas in place', () => {
    const doc = api(
      {
        Item: BASE,
        Odd: { discriminator: 'x', oneOf: [ref('Item')] },
        Bare: { discriminator: { propertyName: 'k' }, oneOf: [ref('Item')] },
      },
      operation(
        {
          type: 'object',
          properties: { item: { type: 'string', readOnly: true }, a: { type: 'string' }, gone: ref('Missing') },
          discriminator: { propertyName: 'a' },
        },
        { oneOf: [ref('Odd'), ref('Bare'), { $ref: '#/components/schemas/Item/properties/id' }] },
      ),
    );
    const { document, splits } = filterByPosition(doc);
    expect(splits.size).toBe(0);
    expect(getAtPointer(document, '/components/schemas/Item/properties')).toEqual({
      id: { type: 'string', readOnly: true },
      name: { type: 'string' },
    });
    expect(
      getAtPointer(document, '/paths/~1items/post/requestBody/content/application~1json/schema/properties'),
    ).toEqual({ a: { type: 'string' }, gone: ref('Missing') });
    expect(getAtPointer(document, '/components/schemas/Bare')).toEqual({
      discriminator: { propertyName: 'k' },
      oneOf: [ref('Item')],
    });
  });

  it('drops properties whose flag comes through a $ref or an allOf part, with their required names', () => {
    const doc = api(
      {
        Id: { type: 'string', readOnly: true },
        Stamp: { type: 'string', format: 'date-time', readOnly: true },
        Key: { allOf: [{ type: 'string' }, { writeOnly: true }] },
        Loop: { allOf: [ref('Loop')] },
        Thing: {
          type: 'object',
          required: ['id', 'name', 'secret', 'created'],
          additionalProperties: false,
          properties: {
            id: ref('Id'),
            created: { allOf: [ref('Stamp')], description: 'when' },
            name: { type: 'string' },
            secret: ref('Key'),
            loop: ref('Loop'),
          },
        },
      },
      operation(ref('Thing'), ref('Thing')),
    );
    const { document, splits } = filterByPosition(doc);
    expect([...splits.keys()]).toEqual(['Thing']);
    expect(getAtPointer(document, '/components/schemas/ThingRequest')).toEqual({
      type: 'object',
      required: ['name', 'secret'],
      additionalProperties: false,
      properties: { name: { type: 'string' }, secret: ref('Key'), loop: ref('Loop') },
    });
    expect(getAtPointer(document, '/components/schemas/ThingResponse')).toEqual({
      type: 'object',
      required: ['id', 'name', 'created'],
      additionalProperties: false,
      properties: {
        id: ref('Id'),
        created: { allOf: [ref('Stamp')], description: 'when' },
        name: { type: 'string' },
        loop: ref('Loop'),
      },
    });
  });

  it('leaves documents without component schemas alone', () => {
    const doc: JsonObject = { openapi: '3.1.0', info: { title: 't', version: '1' }, paths: {} };
    expect(filterByPosition(doc).document).toEqual(doc);
  });
});
