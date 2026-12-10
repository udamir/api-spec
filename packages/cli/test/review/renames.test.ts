import { describe, expect, it } from 'vite-plus/test';
import { buildTree, memoryStore, ordersFiles } from '../support/tree.ts';
import { changedFiles } from '../../src/review/files.ts';
import { detectRenames, nameOf } from '../../src/review/renames.ts';
import { loadSide } from '../../src/review/side.ts';

const MODEL = (tag: string, extra = ''): string =>
  `v1.1:\n  type: string\nmigrations:\n  v1.0:\n    tag: BASELINE\n  v1.1:\n    tag: ${tag}\n${extra}`;

async function renames(base: Record<string, string>, head: Record<string, string>) {
  const sides = {
    base: await loadSide(memoryStore(base), { rev: 'base' }),
    head: await loadSide(memoryStore(head), { rev: 'head' }),
  };
  return detectRenames(changedFiles(sides.base, sides.head));
}

describe('detectRenames', () => {
  const tree = ordersFiles('shared');

  it('pairs a model file only when its history moved with it', async () => {
    const base = { ...tree, 'types/A.yaml': MODEL('T-1'), 'types/B.yaml': MODEL('T-2') };
    const { 'types/A.yaml': a, 'types/B.yaml': b, ...rest } = base;
    const head = {
      ...rest,
      'types/A2.yaml': a ?? '',
      'types/B2.yaml': 'v1.0:\n  type: string\nmigrations:\n  v1.0:\n    tag: BASELINE\n',
      'types/C.yaml': 'type: string\n',
      'types/D.yaml': MODEL('T-9'),
    };
    const found = await renames({ ...base, 'types/B.yaml': b ?? '', 'types/E.yaml': 'type: string\n' }, head);
    expect(found.items).toMatchObject([{ kind: 'model', from: 'A', to: 'A2', breakingForClients: true }]);
    expect([...found.models]).toEqual([['types/A2.yaml', 'types/A.yaml']]);
  });

  it('pairs endpoints by route (operation renamed) or by name (moved), and leaves the rest', async () => {
    const { 'api/orders/getOrder.yaml': get, 'api/orders/listOrders.yaml': list, ...rest } = tree;
    const head = {
      ...rest,
      'api/orders/fetchOrder.yaml': get ?? '',
      'api/all/listOrders.yaml': (list ?? '').replace('GET /orders', 'GET /all/orders'),
      'api/odd/bad.yaml': 'x-aspec-endpoint: FETCH /x\n',
    };
    const found = await renames({ ...tree, 'api/odd/worse.yaml': 'x-aspec-endpoint: FETCH /y\n' }, head);
    expect(found.items.map((item) => [item.kind, item.from, item.to])).toEqual([
      ['operation', 'getOrder', 'fetchOrder'],
      ['endpoint-move', 'GET /orders', 'GET /all/orders'],
    ]);
  });

  it('names a file by its decoded name, else its path', async () => {
    const loaded = await buildTree(tree);
    const file = loaded.files.get('openapi.yaml');
    if (file === undefined) throw new Error('no root');
    expect(nameOf(file)).toBe('openapi.yaml');
    const order = loaded.files.get('schemas/Order.yaml');
    expect(order === undefined ? '' : nameOf(order)).toBe('Order');
  });
});
