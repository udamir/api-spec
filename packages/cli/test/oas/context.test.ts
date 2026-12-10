import { describe, expect, it } from 'vite-plus/test';
import {
  OPAQUE,
  ROOT_CONTEXTS,
  SCALAR,
  childContext,
  contextName,
  isSchemaContext,
  isVersionKey,
  listOf,
  mapOf,
  nodeKind,
  object,
  parseVersionKey,
  sameContext,
  walkContexts,
  type Context,
} from '../../src/oas/index.ts';

function nameAt(root: Context, path: readonly (string | number)[], value: unknown = {}): string {
  let context = root;
  for (const key of path) context = childContext(context, key, typeof value === 'object' && value !== null ? {} : null);
  return contextName(context);
}

describe('childContext', () => {
  it('resolves OpenAPI positions', () => {
    const endpoint = ROOT_CONTEXTS.endpoint;
    expect(nameAt(endpoint, ['responses', '200', 'content', 'application/json', 'schema'])).toBe('Schema');
    expect(nameAt(endpoint, ['parameters'])).toBe('list<Parameter>');
    expect(nameAt(endpoint, ['parameters', 0, 'schema', 'properties'])).toBe('ordered<Schema>');
    expect(nameAt(endpoint, ['x-aspec-versions'])).toBe('versions<scalar>');
    expect(nameAt(endpoint, ['callbacks', 'onEvent', '{$request.body#/url}', 'post'])).toBe('Operation');
    expect(nameAt(endpoint, ['security', 0, 'oauth'])).toBe('set');
    expect(nameAt(endpoint, ['security', 0, 'oauth', 0])).toBe('scalar');
    expect(nameAt(endpoint, ['tags', 0])).toBe('opaque');
    expect(nameAt(endpoint, ['summary'])).toBe('text');
    expect(nameAt(endpoint, ['x-custom'])).toBe('opaque');
    expect(nameAt(endpoint, ['operationIdLike'])).toBe('scalar');
    expect(nameAt(endpoint, ['summary', 'x'])).toBe('opaque');
    expect(nameAt(ROOT_CONTEXTS.openapi, ['x-aspec-paths', '/a', 'parameters'])).toBe('list<Parameter>');
    expect(nameAt(ROOT_CONTEXTS.openapi, ['components', 'securitySchemes', 'k', 'flows', 'implicit', 'scopes'])).toBe(
      'map<text>',
    );
    expect(nameAt(ROOT_CONTEXTS.schema, ['dependentRequired', 'a'])).toBe('set');
    expect(nameAt(ROOT_CONTEXTS.schema, ['default'])).toBe('opaque');
  });

  it('resolves model, migration and plain files', () => {
    expect(nameAt(ROOT_CONTEXTS['schema-model'], ['v1.0', 'properties', 'id'])).toBe('Schema');
    expect(nameAt(ROOT_CONTEXTS['schema-model'], ['migrations', 'v1.1', 'add', 0])).toBe('ChangeItem');
    expect(nameAt(ROOT_CONTEXTS['schema-model'], ['migrations', 'v1.1', 'add', 0, 'value'])).toBe('opaque');
    expect(nameAt(ROOT_CONTEXTS['schema-model'], ['notAVersion'])).toBe('scalar');
    expect(nameAt(ROOT_CONTEXTS.migration, ['changes', 0, 'content'])).toBe('opaque');
    expect(nameAt(ROOT_CONTEXTS.manifest, ['lint'])).toBe('opaque');
    expect(nameAt(ROOT_CONTEXTS.inventory, ['migrations', 0])).toBe('Reference');
    expect(nameAt(ROOT_CONTEXTS.plain, ['a'])).toBe('opaque');
    expect(nameAt(ROOT_CONTEXTS.openapi, ['paths', '/a', 'get', 'responses', '200', 'links', 'l', 'parameters'])).toBe(
      'opaque',
    );
  });

  it('refines Reference Objects and example records by value', () => {
    const responses = mapOf(object('Response'));
    expect(contextName(childContext(responses, '200', { $ref: '#/x' }))).toBe('Reference');
    expect(contextName(childContext(responses, '200', { $ref: 1 }))).toBe('Response');
    expect(contextName(childContext(mapOf(object('Schema')), 'S', { $ref: './S.yaml' }))).toBe('Schema');
    const examples = ROOT_CONTEXTS['example-model'];
    const content = childContext(examples, 'v1.0', {});
    expect(contextName(childContext(content, 'NotFound', { summary: 's', value: { code: 1 }, 'x-a': 1 }))).toBe(
      'Example',
    );
    expect(contextName(childContext(content, 'Record', { id: 1, name: 'x' }))).toBe('opaque');
    expect(contextName(childContext(content, 'Scalar', 3))).toBe('ExampleOrRecord');
  });
});

describe('nodeKind', () => {
  it('maps contexts and values to merge kinds', () => {
    expect(nodeKind(object('Schema'), {})).toBe('object');
    expect(nodeKind(mapOf(object('Schema')), {})).toBe('named-map');
    expect(nodeKind(childContext(object('Schema'), 'properties', {}), {})).toBe('ordered-map');
    expect(nodeKind(childContext(object('Endpoint'), 'x-aspec-versions', {}), {})).toBe('version-map');
    expect(nodeKind(listOf(object('Parameter')), [])).toBe('keyed-array');
    expect(nodeKind(listOf(object('Schema')), [])).toBe('protected-sequence');
    expect(nodeKind(childContext(object('Schema'), 'required', []), [])).toBe('set');
    expect(nodeKind(childContext(object('Schema'), 'enum', []), [])).toBe('protected-sequence');
    expect(nodeKind(SCALAR, [])).toBe('opaque');
    expect(nodeKind(SCALAR, {})).toBe('opaque');
    expect(nodeKind(listOf(object('Schema')), {})).toBe('opaque');
    expect(nodeKind(childContext(object('Schema'), 'description', 'x'), 'x')).toBe('text');
    expect(nodeKind(childContext(object('Schema'), 'description', 1), 1)).toBe('scalar');
    expect(nodeKind(SCALAR, 1)).toBe('scalar');
    expect(nodeKind(OPAQUE, {})).toBe('opaque');
  });
});

describe('helpers', () => {
  it('recognize version keys and schema positions', () => {
    expect(isVersionKey('v1.0')).toBe(true);
    expect(isVersionKey('v01.0')).toBe(false);
    expect(isVersionKey('migrations')).toBe(false);
    expect(parseVersionKey('v2.13')).toEqual([2, 13]);
    expect(parseVersionKey('x')).toBeUndefined();
    expect(isSchemaContext(object('Schema'))).toBe(true);
    expect(isSchemaContext(SCALAR)).toBe(false);
    expect(sameContext(mapOf(object('Schema')), mapOf(object('Schema')))).toBe(true);
    expect(sameContext(mapOf(object('Schema')), listOf(object('Schema')))).toBe(false);
  });
});

describe('walkContexts', () => {
  it('visits every node in pre-order with its context, without entering opaque nodes', () => {
    const endpoint = {
      'x-aspec-endpoint': 'GET /a',
      parameters: [{ name: 'id', in: 'path', schema: { type: 'string' } }],
      responses: { '200': { description: 'ok', content: { 'application/json': { example: { deep: { x: 1 } } } } } },
    };
    const visited = [...walkContexts(endpoint, ROOT_CONTEXTS.endpoint)].map(
      (n) => `${n.pointer} ${contextName(n.context)} ${n.kind}`,
    );
    expect(visited).toEqual([
      ' Endpoint object',
      '/x-aspec-endpoint opaque opaque',
      '/parameters list<Parameter> keyed-array',
      '/parameters/0 Parameter object',
      '/parameters/0/name scalar scalar',
      '/parameters/0/in scalar scalar',
      '/parameters/0/schema Schema object',
      '/parameters/0/schema/type set scalar',
      '/responses map<Response> named-map',
      '/responses/200 Response object',
      '/responses/200/description text text',
      '/responses/200/content map<MediaType> named-map',
      '/responses/200/content/application~1json MediaType object',
      '/responses/200/content/application~1json/example opaque opaque',
    ]);
    expect([...walkContexts(3, SCALAR)]).toHaveLength(1);
  });
});
