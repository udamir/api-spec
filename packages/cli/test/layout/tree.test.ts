import { describe, expect, it } from 'vite-plus/test';
import { buildTree, memoryStore, ordersFiles, ordersTree } from '../support/tree.ts';
import { writeCanonical } from '../../src/normalize/index.ts';
import type { FileStore } from '../../src/store/index.ts';
import { GENERATED_HEADER, parseYaml } from '../../src/yaml/index.ts';
import {
  DEFAULT_LAYOUT,
  filesOfKind,
  loadTree,
  rootKindOf,
  treeFolderOf,
  type ParseCache,
} from '../../src/layout/index.ts';

const HEADER = `${GENERATED_HEADER}\n`;

describe('loadTree', () => {
  it('loads the shared-mode orders tree', async () => {
    const tree = await ordersTree('shared');
    expect(tree.findings).toEqual([]);
    expect([...tree.files.keys()]).toEqual([
      'api/orders/createOrder.yaml',
      'api/orders/getOrder.yaml',
      'api/orders/listOrders.yaml',
      'openapi.yaml',
      'schemas/Money.yaml',
      'schemas/Order.yaml',
      'schemas/errors/Error.yaml',
      'securitySchemes/bearerAuth.yaml',
      'types/OrderId.yaml',
      'types/OrderStatus.yaml',
    ]);
    const order = tree.files.get('schemas/Order.yaml');
    expect(order).toMatchObject({
      kind: 'schema-model',
      folder: 'schemas',
      name: 'Order',
      contentPointer: '/v1.0',
      hasHeader: true,
    });
    expect(order?.model?.history).toEqual([
      {
        version: 'v1.0',
        entry: {
          tag: 'BASELINE',
          note: 'Import of contracts/orders.yaml (OpenAPI 3.1.0, mode shared), component Order; Customer inline (one user)',
        },
      },
    ]);
    const endpoint = tree.files.get('api/orders/getOrder.yaml');
    expect(endpoint).toMatchObject({
      kind: 'endpoint',
      name: 'getOrder',
      route: { kind: 'path', method: 'GET', path: '/orders/{orderId}' },
      versions: [{ version: 'v1.0', tag: 'BASELINE' }],
      contentPointer: '',
    });
    expect(endpoint?.ranges.get('/responses/200')).toMatchObject({ startLine: 16 });
    expect(tree.files.get('openapi.yaml')).toMatchObject({ kind: 'openapi', hasHeader: true });
    expect(tree.files.get('openapi.yaml')).not.toHaveProperty('name');
    expect(filesOfKind(tree, 'endpoint').map((file) => file.name)).toEqual(['createOrder', 'getOrder', 'listOrders']);
    expect(filesOfKind(tree, 'security-scheme').map((file) => file.name)).toEqual(['bearerAuth']);
  });

  it('loads the isolated-mode tree without findings', async () => {
    const tree = await ordersTree('isolated');
    expect(tree.findings).toEqual([]);
    expect(filesOfKind(tree, 'schema-model').map((file) => file.path)).toEqual([
      'schemas/errors/Error.yaml',
      'types/OrderId.yaml',
      'types/OrderStatus.yaml',
    ]);
  });

  it('leaves operating-system and editor droppings in tree folders out of the tree', async () => {
    const droppings = [
      'api/.DS_Store',
      'schemas/Thumbs.db',
      'types/desktop.ini',
      'api/x.yaml~',
      'schemas/.Order.yaml.swp',
    ];
    const files = { ...ordersFiles('shared'), ...Object.fromEntries(droppings.map((path) => [path, 'junk'])) };
    const tree = await loadTree(memoryStore(files));
    expect(tree.findings).toEqual([]);
    for (const path of droppings) {
      expect(tree.files.has(path), path).toBe(false);
      expect(treeFolderOf(path, DEFAULT_LAYOUT), path).toBeUndefined();
    }
    expect(treeFolderOf('schemas/Ds_Store.yaml', DEFAULT_LAYOUT)).toBe('schemas');
  });

  it('keeps every fixture file in canonical form', () => {
    for (const mode of ['shared', 'isolated'] as const) {
      for (const [path, text] of Object.entries(ordersFiles(mode))) {
        if (!path.endsWith('.yaml') || path === 'aspec.yaml') continue;
        const kind =
          path === 'openapi.yaml'
            ? 'openapi'
            : path.startsWith('api/')
              ? 'endpoint'
              : path.startsWith('security')
                ? 'security-scheme'
                : 'schema-model';
        expect(writeCanonical(parseYaml(text).value, rootKindOf(kind)), `${mode}/${path}`).toBe(text);
      }
    }
  });

  it('reports parse, folder, version and marker problems', async () => {
    const tree = await buildTree({
      'aspec.yaml': 'format: 1\n',
      'README.md': '# not a tree file\n',
      'openapi.yaml': 'openapi: [\n',
      'api/a/x.yaml': `${HEADER}x-aspec-endpoint: get /a\nresponses: {}\n`,
      'api/a/y.yaml': 'x-aspec-endpoint: GET /y\nx-aspec-versions: { v1.1: A }\n',
      'api/a/_examples/y.yaml': 'r: {}\n',
      'schemas/A.yaml': 'type: object\n',
      'schemas/B.yaml': "'v1.1': { type: object }\nmigrations: { v1.0: { tag: BASELINE } }\n",
      'types/T.md': 'text',
    });
    expect(tree.files.has('README.md')).toBe(false);
    expect(tree.files.get('openapi.yaml')).toMatchObject({ kind: 'unknown', parsed: false, value: null });
    expect(tree.files.get('api/a/x.yaml')).toMatchObject({ kind: 'endpoint', versions: [] });
    expect(tree.files.get('api/a/x.yaml')).not.toHaveProperty('route');
    expect(
      tree.findings.map((finding) => [
        finding.rule,
        finding.message.template,
        finding.location.file,
        finding.location.pointer,
      ]),
    ).toEqual([
      ['TR-005', 'route-form', 'api/a/x.yaml', '/x-aspec-endpoint'],
      ['RV-007', 'missing', 'api/a/x.yaml', '/x-aspec-versions'],
      ['RV-007', 'malformed', 'api/a/y.yaml', '/x-aspec-versions/v1.1'],
      ['IN-001', 'syntax', 'openapi.yaml', undefined],
      ['RV-002', 'not-versioned', 'schemas/A.yaml', ''],
      ['RV-002', 'history-sequence', 'schemas/B.yaml', '/v1.1'],
      ['RV-014', 'not-yaml', 'types/T.md', ''],
    ]);
    const history = await buildTree({ 'schemas/C.yaml': "'v1.0': {}\nmigrations: { v1.0: { tag: 1 } }\n" });
    expect(history.findings.map((finding) => finding.message.template)).toEqual(['history-entry', 'history-sequence']);
  });

  it('uses the layout and skips files that vanish while loading', async () => {
    const files = new Map([
      ['endpoints/a.yaml', `${HEADER}x-aspec-endpoint: GET /a\nx-aspec-versions: { v1.0: BASELINE }\n`],
    ]);
    const store: FileStore = {
      kind: 'memory',
      list: async () => ['endpoints/a.yaml', 'endpoints/gone.yaml', 'api/b.yaml'],
      read: async (path) => {
        const text = files.get(path);
        return text === undefined ? undefined : new TextEncoder().encode(text);
      },
    };
    const tree = await loadTree(store, { layout: { apiFolder: 'endpoints', stripApiPathPrefix: '' } });
    expect([...tree.files.keys()]).toEqual(['endpoints/a.yaml']);
    expect(tree.layout.apiFolder).toBe('endpoints');
  });

  it('parses a file once for every load sharing a parse cache (same path, same bytes)', async () => {
    const files = ordersFiles('shared');
    const cache: ParseCache = new Map();
    const first = await loadTree(memoryStore(files), { cache });
    expect(cache.size).toBe(first.files.size);
    const changed = { ...files, 'openapi.yaml': `${files['openapi.yaml'] ?? ''}x-note: changed\n` };
    const second = await loadTree(memoryStore(changed), { cache });
    expect(cache.size).toBe(first.files.size + 1);
    expect(second.files.get('types/OrderStatus.yaml')?.value).toBe(first.files.get('types/OrderStatus.yaml')?.value);
    expect(second.files.get('openapi.yaml')?.value).not.toBe(first.files.get('openapi.yaml')?.value);
    expect(second).toEqual(await loadTree(memoryStore(changed)));
  });
});
