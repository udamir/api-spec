import { describe, expect, it } from 'vite-plus/test';
import { buildTree, ordersTree } from '../support/tree.ts';
import { getAtPointer } from '../../src/util/index.ts';
import { OriginRecorder, assemble, componentRef, componentTable, mapReference } from '../../src/assemble/index.ts';

const MODEL = (content: string): string => `'v1.0':\n${content}\nmigrations: { v1.0: { tag: BASELINE } }\n`;
const ENDPOINT = (route: string, body: string): string =>
  `x-aspec-endpoint: ${route}\nx-aspec-versions: { v1.0: BASELINE }\n${body}\n`;

describe('assemble', () => {
  it('assembles the shared orders tree', async () => {
    const tree = await ordersTree('shared');
    const { document, origins, components, operations, routeCollisions } = assemble(tree);
    expect(Object.keys(document)).toEqual(['openapi', 'info', 'servers', 'tags', 'security', 'paths', 'components']);
    expect(Object.keys(document['paths'] ?? {})).toEqual(['/orders', '/orders/{orderId}']);
    expect(getAtPointer(document, '/paths/~1orders/get/operationId')).toBe('listOrders');
    expect(Object.keys(getAtPointer(document, '/paths/~1orders~1{orderId}/get') ?? {})).toEqual([
      'operationId',
      'summary',
      'tags',
      'parameters',
      'responses',
    ]);
    expect(getAtPointer(document, '/paths/~1orders~1{orderId}/get/parameters/0/schema')).toEqual({
      $ref: '#/components/schemas/OrderId',
    });
    expect(Object.keys(getAtPointer(document, '/components/schemas') ?? {})).toEqual([
      'Error',
      'Money',
      'Order',
      'OrderId',
      'OrderStatus',
    ]);
    expect(getAtPointer(document, '/components/securitySchemes/bearerAuth')).toEqual({
      type: 'http',
      scheme: 'bearer',
    });
    expect(getAtPointer(document, '/paths/~1orders/get/x-aspec-endpoint')).toBeUndefined();
    expect([...operations.keys()]).toEqual(['POST /orders', 'GET /orders/{}', 'GET /orders']);
    expect(operations.get('GET /orders/{}')).toMatchObject({
      file: 'api/orders/getOrder.yaml',
      operationId: 'getOrder',
    });
    expect(routeCollisions).toEqual([]);
    expect(components.byFile.get('schemas/errors/Error.yaml')).toBe('Error');

    expect(origins.lookup('/components/schemas/Order/properties/total')).toMatchObject({
      file: 'schemas/Order.yaml',
      pointer: '/v1.0/properties/total',
      role: 'definition',
      range: { startLine: 14 },
    });
    expect(origins.lookup('/paths/~1orders~1{orderId}/get/responses/404')).toMatchObject({
      file: 'api/orders/getOrder.yaml',
      pointer: '/responses/404',
      range: { startLine: 29 },
    });
    expect(origins.lookup('/paths/~1orders/get/operationId')).toMatchObject({
      file: 'api/orders/listOrders.yaml',
      pointer: '',
      role: 'generated',
    });
    expect(origins.lookup('/paths')).toMatchObject({ file: 'openapi.yaml', role: 'generated' });
    expect(origins.lookup('/info/title')).toMatchObject({
      file: 'openapi.yaml',
      pointer: '/info/title',
      role: 'definition',
    });
    expect(origins.lookup('bad')).toBeUndefined();
    expect(origins.entries().map(([pointer]) => pointer)).toContain('/components/schemas/Money');
  });

  it('assembles the isolated tree with its copies inline', async () => {
    const { document } = assemble(await ordersTree('isolated'));
    expect(Object.keys(getAtPointer(document, '/components/schemas') ?? {})).toEqual([
      'Error',
      'OrderId',
      'OrderStatus',
    ]);
    expect(
      getAtPointer(
        document,
        '/paths/~1orders/post/requestBody/content/application~1json/schema/properties/total/x-aspec-schema',
      ),
    ).toBe('Money');
  });

  it('inlines example references, maps discriminators and places path fields and webhooks', async () => {
    const tree = await buildTree({
      'openapi.yaml': [
        'openapi: 3.1.0',
        'info: { title: T, version: "1" }',
        'paths: { /p: { get: { $ref: api/p/getP.yaml } } }',
        'x-aspec-paths:',
        '  /p: { summary: The p resource, parameters: [{ name: q, in: query, schema: { $ref: types/Q.yaml#/v1.0 } }] }',
        '  /only: { description: no operations here }',
        '',
      ].join('\n'),
      'api/p/getP.yaml': ENDPOINT(
        'GET /p',
        [
          'operationId: ignored',
          'responses:',
          "  '200':",
          '    description: ok',
          '    content:',
          '      application/json:',
          '        schema: { $ref: ../../schemas/Pet.yaml#/v1.0, description: A pet }',
          '        examples:',
          '          Shared: { $ref: ../../examples/Pets.yaml#/v1.0/Cat, summary: Overridden }',
          '          Local: { $ref: ./_examples/getP.yaml#/r/A }',
          '          Gone: { $ref: ./_examples/getP.yaml#/r/Missing }',
          '          Scalar: { $ref: ./_examples/getP.yaml#/r/S }',
          '          Number: { $ref: ./_examples/getP.yaml#/r/S/value }',
          '          Elsewhere: { $ref: ../../openapi.yaml }',
          '          Broken: { $ref: "#/nope" }',
        ].join('\n'),
      ),
      'api/p/_examples/getP.yaml': 'r: { A: { value: { a: 1 } }, S: { value: 2 } }\n',
      'api/hooks/shipped.yaml':
        'x-aspec-webhook: POST shipped\nx-aspec-versions: { v1.0: BASELINE }\nresponses: { "200": { description: ok } }\n',
      'examples/Pets.yaml': MODEL('  Cat: { summary: A cat, value: { kind: cat } }'),
      'schemas/Pet.yaml': MODEL(
        '  oneOf: [{ $ref: ./Cat.yaml#/v1.0 }]\n  discriminator: { propertyName: kind, mapping: { cat: ./Cat.yaml#/v1.0, other: ../x.yaml, n: 1 } }',
      ),
      'schemas/Cat.yaml': MODEL('  type: object\n  discriminator: { propertyName: kind }'),
      'types/Q.yaml': MODEL('  type: string'),
    });
    const { document, origins } = assemble(tree);
    const content = '/paths/~1p/get/responses/200/content/application~1json';
    expect(getAtPointer(document, `${content}/examples`)).toEqual({
      Shared: { summary: 'Overridden', value: { kind: 'cat' } },
      Local: { value: { a: 1 } },
      Gone: { $ref: './_examples/getP.yaml#/r/Missing' },
      Scalar: { value: 2 },
      Number: 2,
      Elsewhere: { $ref: '../../openapi.yaml' },
      Broken: { $ref: '#/nope' },
    });
    expect(origins.lookup(`${content}/examples/Shared/value/kind`)).toMatchObject({
      file: 'examples/Pets.yaml',
      pointer: '/v1.0/Cat/value/kind',
    });
    expect(origins.lookup(`${content}/examples/Shared/summary`)).toMatchObject({
      file: 'api/p/getP.yaml',
      pointer: '/responses/200/content/application~1json/examples/Shared/summary',
    });
    expect(getAtPointer(document, '/components/schemas/Pet/discriminator/mapping')).toEqual({
      cat: '#/components/schemas/Cat',
      other: '../x.yaml',
      n: 1,
    });
    expect(getAtPointer(document, '/paths/~1p/get/operationId')).toBe('getP');
    expect(getAtPointer(document, '/paths/~1p/summary')).toBe('The p resource');
    expect(getAtPointer(document, '/paths/~1p/parameters/0/schema/$ref')).toBe('#/components/schemas/Q');
    expect(getAtPointer(document, '/paths/~1only')).toEqual({ description: 'no operations here' });
    expect(origins.lookup('/paths/~1p/summary')).toMatchObject({
      file: 'openapi.yaml',
      pointer: '/x-aspec-paths/~1p/summary',
    });
    expect(getAtPointer(document, '/webhooks/shipped/post/operationId')).toBe('shipped');
    expect(origins.lookup('/webhooks')).toMatchObject({ role: 'generated' });
    expect(getAtPointer(document, '/x-aspec-paths')).toBeUndefined();
  });

  it('handles missing roots, collisions and broken files deterministically', async () => {
    const tree = await buildTree({
      'api/a/x.yaml': ENDPOINT('GET /a/{id}', 'responses: {}'),
      'api/a/y.yaml': ENDPOINT('GET /a/{key}', 'responses: {}'),
      'api/a/w.yaml': ENDPOINT('GET /a/{id}', 'responses: {}'),
      'api/a/z.yaml': ENDPOINT('GET /a/{other}', 'responses: {}'),
      'api/a/bad.yaml': 'x-aspec-endpoint: nope\n',
      'api/a/%E0.yaml': ENDPOINT('GET /b', 'responses: {}'),
      'schemas/a/X.yaml': MODEL('  type: string'),
      'types/X.yaml': MODEL('  type: string'),
      'schemas/%E0.yaml': MODEL('  type: string'),
      'schemas/S.yaml': 'type: http\nscheme: basic\n',
      'securitySchemes/%E0.yaml': 'type: http\nscheme: basic\n',
    });
    const assembled = assemble(tree);
    expect(assembled.document['openapi']).toBe('3.1.0');
    expect(Object.keys(assembled.document['paths'] ?? {})).toEqual(['/a/{id}', '/a/{key}', '/a/{other}']);
    expect(assembled.routeCollisions.map((operation) => operation.file)).toEqual([
      'api/a/x.yaml',
      'api/a/y.yaml',
      'api/a/z.yaml',
    ]);
    expect(getAtPointer(assembled.document, '/paths/~1a~1{id}/get/operationId')).toBe('w');
    expect(Object.keys(getAtPointer(assembled.document, '/components/schemas') ?? {})).toEqual(['X', 'X2']);
    expect(getAtPointer(assembled.document, '/components/securitySchemes')).toBeUndefined();
    expect(assembled.components.collisions).toEqual([{ name: 'X', files: ['schemas/a/X.yaml', 'types/X.yaml'] }]);
    expect(assembled.origins.lookup('/info')).toBeUndefined();
    expect(assembled.origins.lookup('/paths')).toEqual({ file: 'openapi.yaml', pointer: '', role: 'generated' });

    const broken = assemble(await buildTree({ 'openapi.yaml': 'openapi: [' }));
    expect(broken.document).toEqual({ openapi: '3.1.0', paths: {} });
  });

  it('uses a component table it is given', async () => {
    const tree = await buildTree({ 'schemas/A.yaml': MODEL('  type: string') });
    const table = componentTable(tree);
    const extended = {
      ...table,
      byFile: new Map([...table.byFile, ['schemas/Ghost.yaml', 'Ghost']]),
    };
    const { document } = assemble(tree, { components: extended });
    expect(Object.keys(getAtPointer(document, '/components/schemas') ?? {})).toEqual(['A']);
    expect(mapReference(table, 'api/x.yaml', '../schemas/A.yaml#/v1.0/properties/x')).toBe(
      '#/components/schemas/A/properties/x',
    );
    expect(mapReference(table, 'api/x.yaml', 'https://x')).toBe('https://x');
    expect(componentRef('Interval type')).toBe('#/components/schemas/Interval%20type');
    expect(componentRef('a/b')).toBe('#/components/schemas/a~1b');
  });

  it('records origins with the nearest range and keeps the first of two recordings by default', () => {
    const recorder = new OriginRecorder((_file, pointer) =>
      pointer === '/a' ? { startLine: 2, startColumn: 1, endLine: 2, endColumn: 4 } : undefined,
    );
    recorder.set('/x', { file: 'f.yaml', pointer: '/a', role: 'definition' });
    recorder.setDefault('/x', { file: 'g.yaml', pointer: '', role: 'generated' });
    const index = recorder.freeze();
    expect(index.lookup('/x/b/c')).toEqual({
      file: 'f.yaml',
      pointer: '/a/b/c',
      role: 'definition',
      range: { startLine: 2, startColumn: 1, endLine: 2, endColumn: 4 },
    });
    expect(index.lookup('/y')).toBeUndefined();
    const plain = new OriginRecorder(() => undefined);
    plain.set('', { file: 'f.yaml', pointer: '', role: 'generated' });
    expect(plain.freeze().lookup('/q')).toEqual({ file: 'f.yaml', pointer: '/q', role: 'definition' });
  });

  it('looks up escaped and deep pointers by their ancestors', () => {
    const recorder = new OriginRecorder(() => undefined);
    recorder.set('/p~1q', { file: 'f.yaml', pointer: '/a', role: 'generated' });
    const index = recorder.freeze();
    expect(index.lookup('/p~1q')).toEqual({ file: 'f.yaml', pointer: '/a', role: 'generated' });
    expect(index.lookup('/p~1q/r~0s/~1/')).toEqual({ file: 'f.yaml', pointer: '/a/r~0s/~1/', role: 'definition' });
    expect(index.lookup('/p')).toBeUndefined();
    expect(index.lookup('/p~2')).toBeUndefined();
    const deep = `/p~1q${'/properties/x'.repeat(5000)}`;
    expect(index.lookup(deep)?.pointer).toBe(`/a${'/properties/x'.repeat(5000)}`);
  });
});
