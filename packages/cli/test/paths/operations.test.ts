import { describe, expect, it } from 'vite-plus/test';
import { ROOT_CONTEXTS, object as objectContext } from '../../src/oas/index.ts';
import { getAtPointer, type Json } from '../../src/util/index.ts';
import { json, object } from '../support/json.ts';
import {
  addNode,
  getNode,
  hasNode,
  identityPath,
  isReference,
  removeNode,
  renameNode,
  resolveParent,
  resolvePath,
  updateNode,
  type Applied,
} from '../../src/paths/index.ts';

const ENDPOINT = ROOT_CONTEXTS.endpoint;
const SCHEMA = objectContext('Schema');

const operation: Json = {
  'x-aspec-endpoint': 'GET /orders',
  tags: ['orders', 'public'],
  parameters: [
    { name: 'limit', in: 'query', schema: { type: 'integer' } },
    { name: 'id', in: 'path', required: true },
    { $ref: '#/components/parameters/x' },
  ],
  responses: {
    '200': {
      description: 'ok',
      content: {
        'application/json': {
          schema: { $ref: '../../schemas/Order.yaml#/v1.0', required: ['id'], properties: { note: false } },
        },
      },
    },
  },
};

const schema: Json = {
  type: ['object', 'null'],
  required: ['id', 'name'],
  enum: [1, '1', 'x'],
  properties: { id: { type: 'string' }, name: { type: 'string' }, 'a/b': { type: 'string' } },
  allOf: [{ $ref: './A.yaml' }, { type: 'object' }],
};

function value(result: Applied): Json {
  if (!result.ok) throw new Error(`failed: ${result.reason} at ${result.at}`);
  return result.value;
}

describe('resolvePath', () => {
  it('resolves members, identity selectors and positions', () => {
    expect(resolvePath(operation, ENDPOINT, '/parameters/[in=query,name=limit]/schema/type')).toMatchObject({
      ok: true,
      pointer: '/parameters/0/schema/type',
      segments: ['parameters', 0, 'schema', 'type'],
      value: 'integer',
    });
    expect(resolvePath(operation, ENDPOINT, '/tags/[=public]')).toMatchObject({ ok: true, pointer: '/tags/1' });
    expect(resolvePath(schema, SCHEMA, '/allOf/1/type')).toMatchObject({ ok: true, value: 'object' });
    expect(resolvePath(schema, SCHEMA, '/properties/a~1b')).toMatchObject({ ok: true, pointer: '/properties/a~1b' });
    expect(resolvePath(operation, ENDPOINT, '')).toMatchObject({ ok: true, pointer: '', value: operation });
    expect(resolvePath(operation, ENDPOINT, '/parameters/[$ref=#~1components~1parameters~1x]')).toMatchObject({
      ok: true,
      pointer: '/parameters/2',
    });
  });

  it('reports typed failures', () => {
    const at = (path: string, root: Json = operation, context = ENDPOINT) => resolvePath(root, context, path);
    expect(at('x')).toEqual({ ok: false, reason: 'bad-path', at: '' });
    expect(at('/parameters/zz')).toEqual({ ok: false, reason: 'bad-path', at: '/parameters' });
    expect(at('/parameters/0')).toEqual({ ok: false, reason: 'positional', at: '/parameters' });
    expect(at('/tags/0')).toEqual({ ok: false, reason: 'positional', at: '/tags' });
    expect(at('/parameters/-')).toEqual({ ok: false, reason: 'missing', at: '/parameters' });
    expect(at('/parameters/[in=header,name=x]')).toEqual({ ok: false, reason: 'missing', at: '/parameters' });
    expect(at('/allOf/5', schema, SCHEMA)).toEqual({ ok: false, reason: 'missing', at: '/allOf' });
    expect(at('/enum/[=1]', schema, SCHEMA)).toEqual({ ok: false, reason: 'ambiguous', at: '/enum' });
    expect(at('/summary')).toEqual({ ok: false, reason: 'missing', at: '' });
    expect(at('/tags/[=orders]/x')).toEqual({ ok: false, reason: 'not-container', at: '/tags/0' });
    const schemaPath = '/responses/200/content/application~1json/schema';
    expect(at(`${schemaPath}/properties/id/type`)).toEqual({
      ok: false,
      reason: 'missing',
      at: '/responses/200/content/application~1json/schema/properties',
    });
    expect(at(`${schemaPath}/items/type`)).toEqual({ ok: false, reason: 'enters-ref', at: schemaPath });
    expect(at(`${schemaPath}/type`)).toEqual({ ok: false, reason: 'enters-ref', at: schemaPath });
    expect(resolveParent(operation, ENDPOINT, 'x').parent).toEqual({ ok: false, reason: 'bad-path', at: '' });
    expect(resolveParent(operation, ENDPOINT, '').last).toBeUndefined();
    expect(isReference({ $ref: 'a' })).toBe(true);
    expect(isReference({ $ref: 1 })).toBe(false);
  });

  it('gets and tests nodes', () => {
    expect(getNode({ root: schema, context: SCHEMA, path: '/required/[=name]' })).toMatchObject({ value: 'name' });
    expect(hasNode({ root: schema, context: SCHEMA, path: '/required/[=x]' })).toBe(false);
    expect(hasNode({ root: schema, context: SCHEMA, path: '/required/[=id]' })).toBe(true);
  });
});

function add(path: string, item: Json, root: Json = schema, context = SCHEMA) {
  return addNode({ root, context, path }, item);
}

function target(path: string) {
  return { root: schema, context: SCHEMA, path };
}

describe('addNode', () => {
  it('adds members at the end of their object', () => {
    const result = add('/properties/isin', { type: 'string' });
    expect(result).toMatchObject({ ok: true, pointer: '/properties/isin' });
    expect(Object.keys(object(getAtPointer(value(result), '/properties')))).toEqual(['id', 'name', 'a/b', 'isin']);
    expect(getAtPointer(schema, '/properties/isin')).toBeUndefined();
  });

  it('appends, inserts and adds by identity in arrays', () => {
    expect(getAtPointer(value(add('/required/-', 'isin')), '/required')).toEqual(['id', 'name', 'isin']);
    expect(getAtPointer(value(add('/required/[=isin]', 'isin')), '/required')).toEqual(['id', 'name', 'isin']);
    expect(getAtPointer(value(add('/allOf/0', { title: 'x' })), '/allOf')).toHaveLength(3);
    expect(add('/allOf/2', {})).toMatchObject({ ok: true, pointer: '/allOf/2' });
    const param = { in: 'header', name: 'X-Trace' };
    const added = addNode({ root: operation, context: ENDPOINT, path: '/parameters/-' }, param);
    expect(added).toMatchObject({ ok: true, pointer: '/parameters/3' });
    expect(
      addNode({ root: operation, context: ENDPOINT, path: '/parameters/[in=header,name=X-Trace]' }, param),
    ).toMatchObject({
      ok: true,
    });
    expect(add('/allOf/-', { type: 'string' })).toMatchObject({ ok: true, pointer: '/allOf/2' });
  });

  it('refuses failed preconditions', () => {
    expect(add('', {})).toEqual({ ok: false, reason: 'exists', at: '' });
    expect(add('/required/-', 'id')).toEqual({ ok: false, reason: 'exists', at: '/required' });
    expect(add('/required/[=id]', 'id')).toEqual({ ok: false, reason: 'exists', at: '/required' });
    expect(add('/required/[=id]', 'zz')).toEqual({ ok: false, reason: 'exists', at: '/required' });
    expect(add('/required/[=x]', 'y')).toEqual({ ok: false, reason: 'selector-mismatch', at: '/required' });
    expect(add('/enum/[=1]', 'q')).toEqual({ ok: false, reason: 'ambiguous', at: '/enum' });
    expect(add('/required/0', 'x')).toEqual({ ok: false, reason: 'positional', at: '/required' });
    expect(add('/allOf/9', {})).toEqual({ ok: false, reason: 'missing', at: '/allOf' });
    expect(add('/required/zz', 'x')).toEqual({ ok: false, reason: 'bad-path', at: '/required' });
    expect(add('/properties/id', {})).toEqual({ ok: false, reason: 'exists', at: '/properties/id' });
    expect(add('/nope/x', 1)).toEqual({ ok: false, reason: 'missing', at: '' });
    expect(add('/properties/id/type/x', 1)).toEqual({ ok: false, reason: 'not-container', at: '/properties/id/type' });
    expect(add('/x', 1, 'scalar')).toEqual({ ok: false, reason: 'not-container', at: '' });
    const schemaPath = '/responses/200/content/application~1json/schema';
    expect(addNode({ root: operation, context: ENDPOINT, path: `${schemaPath}/description` }, 'd')).toMatchObject({
      ok: true,
    });
    expect(addNode({ root: operation, context: ENDPOINT, path: `${schemaPath}/items/type` }, 'string')).toMatchObject({
      ok: false,
      reason: 'enters-ref',
    });
  });
});

describe('removeNode, updateNode, renameNode', () => {
  it('removes', () => {
    expect(getAtPointer(value(removeNode(target('/required/[=id]'))), '/required')).toEqual(['name']);
    expect(getAtPointer(value(removeNode(target('/properties/name'))), '/properties')).not.toHaveProperty('name');
    expect(removeNode(target(''))).toEqual({ ok: false, reason: 'root', at: '' });
    expect(removeNode(target('/properties/x'))).toEqual({ ok: false, reason: 'missing', at: '/properties' });
  });

  it('updates, the root included', () => {
    const updated = updateNode(
      { root: operation, context: ENDPOINT, path: '/parameters/[in=path,name=id]/required' },
      false,
    );
    expect(getAtPointer(value(updated), '/parameters/1/required')).toBe(false);
    expect(getAtPointer(value(updateNode(target('/properties/id/type'), 'integer')), '/properties/id')).toEqual({
      type: 'integer',
    });
    expect(value(updateNode(target(''), true))).toBe(true);
    expect(updateNode(target('/x'), 1)).toEqual({ ok: false, reason: 'missing', at: '' });
  });

  it('refuses an update that gives a set or keyed-array element the identity of a sibling (exists)', () => {
    expect(updateNode(target('/required/[=id]'), 'name')).toEqual({ ok: false, reason: 'exists', at: '/required/0' });
    expect(updateNode(target('/enum/[=x]'), 1)).toMatchObject({ ok: false, reason: 'exists' });
    const twin = { root: operation, context: ENDPOINT, path: '/parameters/[in=path,name=id]' };
    expect(updateNode(twin, { name: 'limit', in: 'query' })).toMatchObject({ ok: false, reason: 'exists' });
    expect(getAtPointer(value(updateNode(target('/required/[=id]'), 'id')), '/required')).toEqual(['id', 'name']);
    expect(getAtPointer(value(updateNode(target('/required/[=id]'), 'key')), '/required')).toEqual(['key', 'name']);
    expect(getAtPointer(value(updateNode(target('/allOf/1'), { $ref: './A.yaml' })), '/allOf/1')).toEqual({
      $ref: './A.yaml',
    });
    const updated = updateNode({ ...twin, path: '/parameters/[in=path,name=id]/name' }, 'limit');
    expect(getAtPointer(value(updated), '/parameters/1/name')).toBe('limit');
  });

  it('renames in place', () => {
    const result = renameNode(target('/properties/id'), 'key');
    expect(result).toMatchObject({ ok: true, pointer: '/properties/key' });
    expect(Object.keys(object(getAtPointer(value(result), '/properties')))).toEqual(['key', 'name', 'a/b']);
    expect(renameNode(target(''), 'x')).toEqual({ ok: false, reason: 'root', at: '' });
    expect(renameNode(target('/properties/id'), 'name')).toEqual({ ok: false, reason: 'exists', at: '/properties' });
    expect(renameNode(target('/properties/x'), 'y')).toEqual({ ok: false, reason: 'missing', at: '/properties' });
    expect(renameNode(target('/nope/x'), 'y')).toEqual({ ok: false, reason: 'missing', at: '' });
    expect(renameNode(target('/required/[=id]'), 'y')).toEqual({
      ok: false,
      reason: 'not-renamable',
      at: '/required/0',
    });
  });

  it('keeps __proto__ members as data', () => {
    const root = json('{"__proto__": {"a": 1}, "b": 2}');
    const result = value(updateNode({ root, context: SCHEMA, path: '/__proto__/a' }, 3));
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toEqual({ a: 3 });
  });
});

describe('identityPath', () => {
  it('turns positions into identity selectors', () => {
    expect(identityPath(operation, ENDPOINT, '/parameters/1/required')).toEqual({
      ok: true,
      path: '/parameters/[in=path,name=id]/required',
    });
    expect(identityPath(operation, ENDPOINT, '/tags/1')).toEqual({ ok: true, path: '/tags/[=public]' });
    expect(identityPath(schema, SCHEMA, '/allOf/1/type')).toEqual({ ok: true, path: '/allOf/1/type' });
    expect(identityPath(operation, ENDPOINT, '/parameters/2')).toEqual({
      ok: true,
      path: '/parameters/[$ref=#~1components~1parameters~1x]',
    });
  });

  it('reports missing nodes and elements without identity', () => {
    expect(identityPath(operation, ENDPOINT, 'x')).toEqual({ ok: false, reason: 'missing', at: '' });
    expect(identityPath(operation, ENDPOINT, '/parameters/9')).toEqual({
      ok: false,
      reason: 'missing',
      at: '/parameters',
    });
    expect(identityPath(operation, ENDPOINT, '/parameters/x')).toEqual({
      ok: false,
      reason: 'missing',
      at: '/parameters',
    });
    expect(identityPath(operation, ENDPOINT, '/nope')).toEqual({ ok: false, reason: 'missing', at: '' });
    expect(identityPath({ parameters: [{ in: 'query' }] }, ENDPOINT, '/parameters/0')).toEqual({
      ok: false,
      reason: 'no-identity',
      at: '/parameters',
    });
    expect(identityPath('x', ENDPOINT, '/a')).toEqual({ ok: false, reason: 'missing', at: '' });
  });
});
