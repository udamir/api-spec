import { describe, expect, it } from 'vite-plus/test';
import { listOf, mapOf, object, OPAQUE, SCALAR, SEQUENCE, SET } from '../../src/oas/index.ts';
import {
  ancestorPaths,
  commonShape,
  contextOf,
  elementIds,
  hashId,
  itemsOf,
  membersOf,
  nodeAt,
  pathSegments,
  rootPlace,
  textOf,
  walkValue,
} from '../../src/merge/places.ts';

describe('elementIds', () => {
  it('names keyed elements by their identity members', () => {
    const parameters = [{ name: 'limit', in: 'query' }, { $ref: './p.yaml' }, { name: 'x' }];
    expect(elementIds(listOf(object('Parameter')), 'parameters', parameters)).toEqual([
      '[in=query,name=limit]',
      '[$ref=./p.yaml]',
      hashId({ name: 'x' }),
    ]);
    expect(elementIds(listOf(object('Server')), 'servers', [{ url: 'https://a' }])).toEqual(['[url=https://a]']);
    expect(elementIds(listOf(object('Tag')), 'tags', [{ name: 'orders' }])).toEqual(['[name=orders]']);
  });

  it('names migration groups by file and composition members by $ref or hash', () => {
    expect(elementIds(listOf(object('ChangeGroup')), 'changes', [{ file: 'a.yaml' }, { file: 'a.yaml' }, {}])).toEqual([
      '[file=a.yaml]',
      '[file=a.yaml]#2',
      hashId({}),
    ]);
    expect(elementIds(listOf(object('Schema')), 'allOf', [{ $ref: './A.yaml#/v1.0' }, { type: 'object' }, 1])).toEqual([
      '[$ref=./A.yaml#/v1.0]',
      hashId({ type: 'object' }),
      hashId(1),
    ]);
    expect(elementIds(listOf(object('Schema')), 'prefixItems', [{ type: 'string' }, { type: 'string' }])).toEqual([
      '0',
      '1',
    ]);
  });

  it('names set and sequence members by value (objects by hash), other lists by hash, opaque arrays by position', () => {
    expect(elementIds(SET, 'required', ['a', 1])).toEqual(['[=a]', '[=1]']);
    expect(elementIds(SEQUENCE, 'enum', ['a', { x: 1 }])).toEqual(['[=a]', hashId({ x: 1 })]);
    expect(elementIds(listOf(mapOf(SET)), 'security', [{ a: [] }])).toEqual([hashId({ a: [] })]);
    expect(elementIds(listOf(object('ChangeItem')), 'add', [{ path: '/a' }])).toEqual(['[path=/a]']);
    expect(elementIds(listOf(object('ChangeItem')), 'add', [{ value: 1 }])).toEqual([hashId({ value: 1 })]);
    expect(elementIds(OPAQUE, 'examples', ['a', 'a'])).toEqual(['0', '1']);
  });
});

describe('places and values', () => {
  it('walks a value with identity paths, slotting the version of a model file', () => {
    const paths = [...walkValue({ 'v1.2': { required: ['a'] }, migrations: {} }, 'schema-model')].map(
      (visit) => visit.place.path,
    );
    expect(paths).toEqual(['', '/{version}', '/{version}/required', '/{version}/required/[=a]', '/migrations']);
  });

  it('finds nodes by identity path', () => {
    const value = { parameters: [{ name: 'a', in: 'query', schema: { type: 'string' } }] };
    expect(nodeAt(value, 'endpoint', '/parameters/[in=query,name=a]/schema')).toEqual({ type: 'string' });
    expect(nodeAt(value, 'endpoint', '/parameters/[in=path,name=a]')).toBeUndefined();
    expect(nodeAt(undefined, 'endpoint', '')).toBeUndefined();
  });

  it('splits identity paths and lists their ancestors', () => {
    expect(pathSegments('')).toEqual([]);
    expect(pathSegments('/servers/[url=https:~1~1a]')).toEqual(['servers', '[url=https://a]']);
    expect(ancestorPaths('/a/b/c')).toEqual(['', '/a', '/a/b']);
  });

  it('narrows values without failing on other kinds', () => {
    expect(membersOf([1])).toEqual({});
    expect(itemsOf({ a: 1 })).toEqual([]);
    expect(textOf(1)).toBe('');
    expect(membersOf({ a: 1 })).toEqual({ a: 1 });
  });

  it('gives the shape every present side shares, or none', () => {
    const place = rootPlace('plain');
    expect(commonShape(place, { base: { a: 1 }, current: undefined, incoming: { b: 2 } })).toEqual({
      shape: 'loose',
      context: OPAQUE,
    });
    expect(commonShape(place, { base: { a: 1 }, current: 1, incoming: undefined })).toBeUndefined();
    expect(contextOf(place, 1)).toEqual(OPAQUE);
    void SCALAR;
  });
});
