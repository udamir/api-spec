import { describe, expect, it } from 'vite-plus/test';
import type { RootKind } from '../../src/oas/index.ts';
import type { Json } from '../../src/util/index.ts';
import { diffValues } from '../../src/merge/diff.ts';
import { findLinkedPairs } from '../../src/merge/linked.ts';
import { createEquality } from '../../src/merge/similar.ts';

function pairs(
  base: Json,
  current: Json,
  incoming: Json,
  root: RootKind = 'schema',
): [string, string, readonly string[]][] {
  const index = findLinkedPairs({ base, current, incoming, root, eq: createEquality().eq });
  const seen = new Set(index.forced.values());
  return [...seen].map((pair) => [pair.kind, pair.container, pair.nodes]);
}

describe('diffValues', () => {
  it('records the smallest changed nodes, element reorders and schema ancestors', () => {
    const changes = diffValues({
      before: { properties: { a: { type: 'string' } }, enum: ['x', 'y'], allOf: [{ $ref: './A.yaml' }] },
      after: { properties: { a: { type: 'integer' } }, enum: ['y', 'x'], allOf: [] },
      root: 'schema',
      eq: createEquality().eq,
    });
    expect(changes.map((change) => [change.segments.join('/'), change.action, change.schemas])).toEqual([
      ['properties/a/type', 'replace', [0, 2]],
      ['enum', 'reorder', [0]],
      ['allOf/[$ref=./A.yaml]', 'remove', [0]],
    ]);
  });
});

function member(ref: string): Json {
  return { $ref: ref, description: 'd', title: 't', deprecated: true };
}

describe('findLinkedPairs', () => {
  it('required (whole list or one member) against properties (whole map or one property)', () => {
    expect(pairs({ properties: { a: {} } }, { properties: {} }, { properties: { a: {} }, required: ['a'] })).toEqual([
      ['required-properties', '', ['/properties/a', '/required/[=a]']],
    ]);
    expect(
      pairs({ properties: { a: {} }, required: ['b'] }, {}, { properties: { a: {} }, required: ['a', 'b'] }),
    ).toEqual([['required-properties', '', ['/properties/a', '/required/[=a]']]]);
    expect(pairs({ properties: { a: {} } }, { properties: { a: {} }, required: ['b'] }, {})).toEqual([]);
  });

  it('ignores non-string required members, edits inside a property, and changes outside schemas', () => {
    expect(pairs({ required: [1], properties: { a: {} } }, { required: [1, 2] }, { required: [1] })).toEqual([]);
    expect(
      pairs(
        { properties: { a: { type: 'string' } } },
        { properties: { a: { type: 'integer' } } },
        { properties: { a: { type: 'string' } }, required: ['a'] },
      ),
    ).toEqual([]);
    expect(pairs({ required: 'a' }, { required: 'b' }, { properties: { b: {} } })).toEqual([]);
    expect(pairs({ title: 'x' }, { title: 'y' }, { title: 'x', description: 'z' })).toEqual([]);
    expect(
      pairs({ properties: { a: {} } }, { properties: { a: false } }, { properties: { a: {} }, required: ['a'] }),
    ).toEqual([]);
  });

  it('values against constraints, and discriminator against members', () => {
    expect(pairs({ enum: [1, 2] }, { enum: [1] }, { enum: [1, 2], examples: [2] })).toEqual([
      ['default-constraints', '', ['/enum', '/examples']],
    ]);
    expect(
      pairs(
        { oneOf: [{ $ref: './A.yaml' }] },
        { oneOf: [{ $ref: './B.yaml' }] },
        { oneOf: [{ $ref: './A.yaml' }], discriminator: { propertyName: 'k' } },
      ),
    ).toEqual([['mapping-members', '', ['/discriminator', '/oneOf']]]);
    const wide = { type: 'object', properties: { p: {}, q: {}, r: {}, s: {} } };
    const edited = { type: 'object', properties: { p: { type: 'string' }, q: {}, r: {}, s: {} } };
    const discriminated = { anyOf: [wide], discriminator: { propertyName: 'k' } };
    expect(pairs({ anyOf: [wide] }, { anyOf: [edited] }, discriminated)).toEqual([]);
    expect(
      pairs(
        { anyOf: [member('./A.yaml')] },
        { anyOf: [member('./B.yaml')] },
        { anyOf: [member('./A.yaml')], discriminator: {} },
      ),
    ).toEqual([['mapping-members', '', ['/anyOf', '/discriminator']]]);
  });

  it('route template against path parameters of an endpoint only', () => {
    const base = {
      'x-aspec-endpoint': 'GET /a/{id}',
      parameters: [
        { name: 'id', in: 'path' },
        { name: 'q', in: 'query' },
      ],
    };
    const current = { ...base, 'x-aspec-endpoint': 'GET /b/{id}' };
    const incoming = {
      ...base,
      parameters: [
        { name: 'id', in: 'path', required: true },
        { name: 'q', in: 'query' },
      ],
    };
    expect(pairs(base, current, incoming, 'endpoint')).toEqual([
      ['route-parameters', '', ['/parameters/[in=path,name=id]', '/x-aspec-endpoint']],
    ]);
    const query = {
      ...base,
      parameters: [
        { name: 'id', in: 'path' },
        { name: 'q', in: 'query', required: true },
      ],
    };
    expect(pairs(base, current, query, 'endpoint')).toEqual([]);
    expect(pairs(base, { ...base, responses: {} }, current, 'endpoint')).toEqual([]);
  });
});
