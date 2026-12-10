import { describe, expect, it } from 'vite-plus/test';
import { buildTree, ordersTree } from '../support/tree.ts';
import {
  buildGraph,
  closures,
  directionFindings,
  endpointUse,
  fileCycles,
  isRecursiveGroup,
  reach,
  referenceLoops,
  stronglyConnected,
  targetsOf,
  usersOf,
} from '../../src/graph/index.ts';

const MODEL = (content: string): string => `'v1.0':\n${content}\nmigrations: { v1.0: { tag: BASELINE } }\n`;

describe('buildGraph', () => {
  it('resolves every reference of the shared orders tree with its use context', async () => {
    const tree = await ordersTree('shared');
    const graph = buildGraph(tree);
    expect(graph.edges.every((edge) => edge.target !== undefined)).toBe(true);
    const get = graph.outgoing.get('api/orders/getOrder.yaml') ?? [];
    expect(get.map((edge) => [edge.pointer, edge.target.file, edge.target.version, edge.use])).toEqual([
      [
        '/parameters/0/schema/$ref',
        'types/OrderId.yaml',
        'v1.0',
        { direction: 'parameter', endpoint: 'GET /orders/{orderId}' },
      ],
      [
        '/responses/200/content/application~1json/schema/$ref',
        'schemas/Order.yaml',
        'v1.0',
        { direction: 'response', endpoint: 'GET /orders/{orderId}', status: '200', mediaType: 'application/json' },
      ],
      [
        '/responses/400/content/application~1json/schema/$ref',
        'schemas/errors/Error.yaml',
        'v1.0',
        { direction: 'response', endpoint: 'GET /orders/{orderId}', status: '400', mediaType: 'application/json' },
      ],
      [
        '/responses/404/content/application~1json/schema/$ref',
        'schemas/errors/Error.yaml',
        'v1.0',
        { direction: 'response', endpoint: 'GET /orders/{orderId}', status: '404', mediaType: 'application/json' },
      ],
    ]);
    expect(graph.outgoing.get('schemas/Order.yaml')?.map((edge) => [edge.pointer, edge.use.direction])).toEqual([
      ['/v1.0/properties/id/$ref', 'schema'],
      ['/v1.0/properties/status/$ref', 'schema'],
      ['/v1.0/properties/total/$ref', 'schema'],
    ]);
    expect(graph.outgoing.has('openapi.yaml')).toBe(false);
    expect(usersOf(graph, 'schemas/Money.yaml')).toEqual(['api/orders/createOrder.yaml', 'schemas/Order.yaml']);
    expect(usersOf(graph, 'openapi.yaml')).toEqual([]);
    expect(targetsOf(graph, 'schemas/Order.yaml')).toEqual([
      'schemas/Money.yaml',
      'types/OrderId.yaml',
      'types/OrderStatus.yaml',
    ]);
    expect(targetsOf(graph, 'types/OrderId.yaml')).toEqual([]);
    expect(directionFindings(tree, graph)).toEqual([]);
    expect(fileCycles(tree, graph)).toEqual([]);
  });

  it('computes reach: the endpoints that reach each file', async () => {
    const tree = await ordersTree('shared');
    const reached = reach(tree, buildGraph(tree));
    expect(reached.get('schemas/Money.yaml')).toEqual([
      'api/orders/createOrder.yaml',
      'api/orders/getOrder.yaml',
      'api/orders/listOrders.yaml',
    ]);
    expect(reached.get('types/OrderId.yaml')).toHaveLength(3);
    expect(reached.get('api/orders/getOrder.yaml')).toEqual(['api/orders/getOrder.yaml']);
    expect(reached.has('openapi.yaml')).toBe(false);
    expect(reached.has('securitySchemes/bearerAuth.yaml')).toBe(false);
  });

  it('records unresolved references, mappings and example uses', async () => {
    const tree = await buildTree({
      'api/a/x.yaml': [
        'x-aspec-endpoint: POST /x',
        'x-aspec-versions: { v1.0: BASELINE }',
        'requestBody:',
        '  content:',
        '    application/json:',
        '      schema: { $ref: ../../schemas/Missing.yaml }',
        '      examples:',
        '        A: { $ref: ./_examples/x.yaml#/request/A }',
        '        B: { value: { $ref: not-a-reference } }',
        'responses:',
        "  '200':",
        '    headers:',
        '      X-Rate: { schema: { $ref: "#/components/schemas/R" } }',
        '  default: { description: d }',
        'callbacks:',
        '  done:',
        "    '{$request.body#/url}':",
        '      post:',
        '        requestBody: { content: { application/json: { schema: { $ref: "https://x/a.yaml" } } } }',
        '',
      ].join('\n'),
      'api/a/_examples/x.yaml': 'request: { A: { value: 1 } }\n',
      'schemas/Pet.yaml': MODEL(
        '  oneOf: [{ $ref: ./Cat.yaml }]\n  discriminator: { propertyName: kind, mapping: { cat: ./Cat.yaml#/v1.0, dog: Dog, bad: ../../x.yaml } }',
      ),
      'schemas/Cat.yaml': MODEL('  type: object'),
      'examples/E.yaml': MODEL('  E: { value: { $ref: ../schemas/Cat.yaml } }'),
    });
    const graph = buildGraph(tree);
    expect(
      graph.edges.map((edge) => [edge.from, edge.pointer, edge.kind, edge.target?.file ?? edge.problem, edge.use]),
    ).toEqual([
      [
        'api/a/x.yaml',
        '/requestBody/content/application~1json/schema/$ref',
        'reference',
        'missing-file',
        { direction: 'request', endpoint: 'POST /x', mediaType: 'application/json' },
      ],
      [
        'api/a/x.yaml',
        '/requestBody/content/application~1json/examples/A/$ref',
        'reference',
        'api/a/_examples/x.yaml',
        { direction: 'example', endpoint: 'POST /x' },
      ],
      [
        'api/a/x.yaml',
        '/responses/200/headers/X-Rate/schema/$ref',
        'reference',
        'same-file',
        { direction: 'header', endpoint: 'POST /x', status: '200' },
      ],
      [
        'api/a/x.yaml',
        '/callbacks/done/{$request.body#~1url}/post/requestBody/content/application~1json/schema/$ref',
        'reference',
        'remote',
        { direction: 'request', endpoint: 'POST /x', callback: true, mediaType: 'application/json' },
      ],
      ['schemas/Pet.yaml', '/v1.0/oneOf/0/$ref', 'reference', 'schemas/Cat.yaml', { direction: 'schema' }],
      ['schemas/Pet.yaml', '/v1.0/discriminator/mapping/cat', 'mapping', 'schemas/Cat.yaml', { direction: 'schema' }],
      ['schemas/Pet.yaml', '/v1.0/discriminator/mapping/bad', 'mapping', 'outside-root', { direction: 'schema' }],
    ]);
    expect(graph.edges[0]?.target).toBeUndefined();
  });

  it('tolerates broken files', async () => {
    const tree = await buildTree({
      'api/a/bad.yaml': 'x-aspec-endpoint: nope\nresponses: { default: { $ref: ../../schemas/D.yaml } }\n',
      'schemas/D.yaml': MODEL('  discriminator: { propertyName: k }'),
      'schemas/E.yaml': 'a: [',
    });
    const graph = buildGraph(tree);
    expect(graph.edges.map((edge) => [edge.from, edge.use])).toEqual([
      ['api/a/bad.yaml', { direction: 'response', status: 'default' }],
    ]);
  });

  it('derives use contexts from pointers', () => {
    expect(endpointUse(undefined, '/parameters/0/schema')).toEqual({ direction: 'parameter' });
    expect(endpointUse('GET /a', '/responses')).toEqual({ direction: 'response', endpoint: 'GET /a' });
    expect(endpointUse('GET /a', '/requestBody')).toEqual({ direction: 'request', endpoint: 'GET /a' });
    expect(endpointUse('GET /a', '/responses/200/content')).toEqual({
      direction: 'response',
      endpoint: 'GET /a',
      status: '200',
    });
    expect(endpointUse('GET /a', 'bad')).toEqual({ direction: 'parameter', endpoint: 'GET /a' });
  });
});

function endpoint(route: string, ref: string): string {
  return `x-aspec-endpoint: ${route}\nx-aspec-versions: { v1.0: BASELINE }\nresponses: { '200': { $ref: ${ref} } }\n`;
}

describe('direction and cycles (RV-015)', () => {
  it('reports references against the direction, between endpoints and cycles that are not recursive groups', async () => {
    const tree = await buildTree({
      'api/a/x.yaml': endpoint('GET /x', './y.yaml'),
      'api/a/y.yaml': endpoint('GET /y', '../b/_examples/z.yaml'),
      'api/a/w.yaml': endpoint('GET /w', './_examples/w.yaml'),
      'api/a/_examples/w.yaml': 'r: { A: { value: 1 } }\n',
      'api/b/_examples/z.yaml': 'r: { A: { $ref: ../../a/x.yaml } }\n',
      'openapi.yaml': 'openapi: 3.1.0\nx-aspec-paths: { /x: { get: { $ref: api/a/x.yaml } } }\n',
      'schemas/A.yaml': MODEL('  properties: { b: { $ref: ./B.yaml }, me: { $ref: ./A.yaml } }'),
      'schemas/B.yaml': MODEL('  properties: { a: { $ref: ./A.yaml }, c: { $ref: ../api/a/x.yaml } }'),
      'types/T.yaml': MODEL('  $ref: ../schemas/A.yaml'),
      'schemas/C.yaml': MODEL('  properties: { u: { $ref: ../types/U.yaml } }'),
      'types/U.yaml': MODEL('  $ref: ../schemas/C.yaml'),
      'securitySchemes/S.yaml': 'type: http\nscheme: basic\ndescription: { $ref: ../types/T.yaml }\n',
    });
    const graph = buildGraph(tree);
    const findings = directionFindings(tree, graph);
    expect(
      findings.map((finding) => [
        finding.message.template,
        finding.location.file,
        finding.location.pointer,
        finding.related,
      ]),
    ).toEqual([
      ['endpoint-to-endpoint', 'api/a/x.yaml', '/responses/200/$ref', [{ file: 'api/a/y.yaml', role: 'target' }]],
      ['foreign-examples', 'api/a/y.yaml', '/responses/200/$ref', [{ file: 'api/b/_examples/z.yaml', role: 'target' }]],
      ['direction', 'api/b/_examples/z.yaml', '/r/A/$ref', [{ file: 'api/a/x.yaml', role: 'target' }]],
      ['direction', 'schemas/B.yaml', '/v1.0/properties/c/$ref', [{ file: 'api/a/x.yaml', role: 'target' }]],
      ['direction', 'types/T.yaml', '/v1.0/$ref', [{ file: 'schemas/A.yaml', role: 'target' }]],
      ['direction', 'types/U.yaml', '/v1.0/$ref', [{ file: 'schemas/C.yaml', role: 'target' }]],
      [
        'cycle',
        'api/a/x.yaml',
        '',
        [
          { file: 'api/a/y.yaml', role: 'cycle-member' },
          { file: 'api/b/_examples/z.yaml', role: 'cycle-member' },
        ],
      ],
      ['cycle', 'schemas/C.yaml', '', [{ file: 'types/U.yaml', role: 'cycle-member' }]],
    ]);
    expect(findings[0]?.location.range).toMatchObject({ startLine: 3 });
    expect(fileCycles(tree, graph)).toEqual([
      ['api/a/x.yaml', 'api/a/y.yaml', 'api/b/_examples/z.yaml'],
      ['schemas/A.yaml', 'schemas/B.yaml'],
      ['schemas/C.yaml', 'types/U.yaml'],
    ]);
    expect(isRecursiveGroup(tree, ['schemas/A.yaml', 'schemas/B.yaml'])).toBe(true);
    expect(isRecursiveGroup(tree, ['schemas/C.yaml', 'types/U.yaml'])).toBe(false);
    expect(closures(tree, graph).get('types/T.yaml')).toEqual(
      new Set([
        'types/T.yaml',
        'schemas/A.yaml',
        'schemas/B.yaml',
        'api/a/x.yaml',
        'api/a/y.yaml',
        'api/b/_examples/z.yaml',
      ]),
    );
  });

  it('finds strongly connected components in reverse topological order', () => {
    const edges: Readonly<Record<string, readonly string[]>> = {
      a: ['b'],
      b: ['c', 'a'],
      c: ['d'],
      d: ['c'],
      e: ['e'],
      f: [],
    };
    expect(stronglyConnected(Object.keys(edges), (node) => edges[node] ?? [])).toEqual([
      ['c', 'd'],
      ['a', 'b'],
      ['e'],
      ['f'],
    ]);
  });
});

describe('reference loops (RF-002 loop)', () => {
  it('finds chains of $ref-only nodes that come back to themselves, once each, smallest member first', async () => {
    const tree = await buildTree({
      'schemas/Self.yaml': MODEL('  $ref: ./Self.yaml#/v1.0'),
      'schemas/B.yaml': MODEL('  $ref: ./A.yaml#/v1.0'),
      'schemas/A.yaml': MODEL('  $ref: ./B.yaml#/v1.0'),
      'schemas/0Into.yaml': MODEL('  $ref: ./B.yaml#/v1.0'),
      'schemas/Rec.yaml': MODEL(
        '  discriminator: { propertyName: k, mapping: { a: ./Alias.yaml } }\n  properties: { me: { $ref: ./Rec.yaml#/v1.0 }, at: { $ref: ./Rec.yaml#/v1.0/properties/me } }',
      ),
      'schemas/Alias.yaml': MODEL('  $ref: ./Rec.yaml#/v1.0'),
      'schemas/Missing.yaml': MODEL('  $ref: ./Nowhere.yaml#/v1.0'),
    });
    const loops = referenceLoops(buildGraph(tree));
    expect(loops.map((loop) => loop.edges.map((edge) => [edge.from, edge.pointer]))).toEqual([
      [
        ['schemas/A.yaml', '/v1.0/$ref'],
        ['schemas/B.yaml', '/v1.0/$ref'],
      ],
      [['schemas/Self.yaml', '/v1.0/$ref']],
    ]);
    expect(loops.map((loop) => loop.first.from)).toEqual(['schemas/A.yaml', 'schemas/Self.yaml']);
    expect(referenceLoops(buildGraph(await ordersTree('shared')))).toEqual([]);
  });
});
