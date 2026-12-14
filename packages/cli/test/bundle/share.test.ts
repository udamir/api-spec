import { expect, it } from 'vite-plus/test';
import { bundleTree, lookupSourceMap, verifyBundle, type BundleOptions } from '../../src/bundle/index.ts';
import { equalityGate } from '../../src/compare/index.ts';
import { getAtPointer, getObject, type JsonObject } from '../../src/util/index.ts';
import { CATALOG, endpoint, model } from '../support/bundleFixture.ts';
import { buildTree } from '../support/tree.ts';

const payload = `responses:
  '200':
    description: Amount output
    content:
      application/json:
        schema:
          type: object
          required: [amount]
          properties:
            amount:
              type: integer
              minimum: 1
`;

const options: BundleOptions = {
  sharing: 'shared',
  name: 'catalog',
  outputs: ['render', 'generator'],
  allof: 'merge',
  format: 'yaml',
  skipCheck: false,
  stampSource: false,
  stripExtensions: [],
};

const shape = '  type: object\n  properties:\n    name:\n      type: string\n';

it('factors both bundles, preserves named aliases and maps extracted payloads to their source', async () => {
  const tree = await buildTree({
    ...CATALOG,
    'api/items/listItems.yaml': endpoint('GET /items', payload),
    'api/items/createItem.yaml': endpoint('POST /items', payload),
    'schemas/A.yaml': model(shape),
    'schemas/B.yaml': model(shape),
  });
  const input = { tree, options };
  const shared = await bundleTree(input);
  const old = await bundleTree({ tree, options: { ...options, sharing: 'isolated' } });
  expect(shared.blocked).toBe(false);
  expect(await verifyBundle(input, shared)).toEqual([]);
  for (const output of shared.outputs) {
    const original = old.outputs.find((candidate) => candidate.kind === output.kind)?.document ?? {};
    const doc = output.document;
    const before = schemaNames(original);
    const added = schemaNames(doc).filter((name) => !before.includes(name));
    expect(added).toEqual(['AmountResponseView']);
    expect(
      equalityGate({ before: original, after: doc, mode: 'planned', planned: [{ type: 'inference', names: added }] })
        .equal,
    ).toBe(true);
    expect(getAtPointer(doc, '/components/schemas/B')).toEqual({ $ref: '#/components/schemas/A' });
    expect(
      lookupSourceMap(output.map, '/components/schemas/AmountResponseView/properties/amount/minimum'),
    ).toMatchObject({
      file: 'api/items/listItems.yaml',
      pointer: '/responses/200/content/application~1json/schema/properties/amount/minimum',
    });
  }
});

function schemaNames(doc: JsonObject): string[] {
  return Object.keys(getObject(getObject(doc, 'components') ?? {}, 'schemas') ?? {});
}
