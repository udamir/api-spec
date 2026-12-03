/**
 * The shop contract in isolated mode (AD §4.5): every endpoint carries its own copies, and the tree `init` writes checks
 * and bundles clean apart from the two imported lint problems (now on every copy of Product).
 */
import { describe, expect, it } from 'vite-plus/test';
import { describeRun } from './support/process.ts';
import { findingLines } from './support/report.ts';
import { addShopContract, createWorkspace, SHOP_INPUT } from './support/workspace.ts';

const PRODUCT = '/content/application~1json/schema';

describe('the shop contract in isolated mode', () => {
  it('imports, checks and bundles with only the imported lint findings', async () => {
    const ws = await createWorkspace();
    await addShopContract(ws.work);
    await ws.work.commitAll('Add the shop contract (OpenAPI 3.0.3)');
    const args = ['init', SHOP_INPUT, '--mode', 'isolated', '--api-folder', '/api'];
    const init = await ws.aspec([...args, '--strip-api-path-prefix', '/api/{version}/'], {
      reports: { json: 'isolated/init.json' },
    });
    expect(init.exitCode, describeRun(init)).toBe(0);
    expect(init.report?.data).toMatchObject({ mode: 'isolated', status: 'committed', gate: { equal: true } });

    const check = await ws.aspec(['check'], { reports: { json: 'isolated/check.json' } });
    expect(check.exitCode, describeRun(check)).toBe(0);
    expect(check.report === undefined ? [] : findingLines(check.report)).toEqual([
      `W SC-004 api/products/createProduct.yaml /requestBody${PRODUCT}/required/0`,
      `W SC-004 api/products/createProduct.yaml /responses/201${PRODUCT}/required/0`,
      'W OA-011 api/products/deleteProduct.yaml /summary',
      `W SC-004 api/products/getProduct.yaml /responses/200${PRODUCT}/required/0`,
      `W SC-004 api/products/listProducts.yaml /responses/200${PRODUCT}/properties/items/items/required/0`,
      `W SC-004 api/products/updateProduct.yaml /requestBody${PRODUCT}/required/0`,
      `W SC-004 api/products/updateProduct.yaml /responses/200${PRODUCT}/required/0`,
    ]);

    const bundle = await ws.aspec(['bundle', '--out-dir', 'dist', '--verify']);
    expect(bundle.exitCode, describeRun(bundle)).toBe(0);
  });
});
