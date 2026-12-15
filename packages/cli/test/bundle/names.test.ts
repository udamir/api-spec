import { expect, it } from 'vite-plus/test';
import { viewBase } from '../../src/bundle/index.ts';
import { CATALOG, model } from '../support/bundleFixture.ts';
import { buildTree } from '../support/tree.ts';

it('treats a schema file as a view only when its reference names another schema file', async () => {
  const tree = await buildTree({
    ...CATALOG,
    'schemas/Missing/view.yaml': model('  $ref: ./Absent.yaml#/v1.0\n'),
    'schemas/Endpoint/view.yaml': model('  $ref: ../../api/items/listItems.yaml\n'),
  });
  const file = (path: string) => {
    const found = tree.files.get(path);
    if (found === undefined) throw new Error('missing ' + path);
    return found;
  };
  expect(viewBase(tree, file('schemas/Item/summary.yaml'))?.path).toBe('schemas/Item/Item.yaml');
  // a reference to a file the tree does not hold, and to a file that is not a schema model
  expect(viewBase(tree, file('schemas/Missing/view.yaml'))).toBeUndefined();
  expect(viewBase(tree, file('schemas/Endpoint/view.yaml'))).toBeUndefined();
});
