/**
 * The shop contract in isolated mode (AD §4.5): every endpoint carries its own copies, and the tree `init` writes checks
 * and bundles clean apart from the imported lint problem.
 */
import { describe, expect, it } from 'vite-plus/test';
import { describeRun } from './support/process.ts';
import { findingLines } from './support/report.ts';
import { addShopContract, createWorkspace, SHOP_INPUT } from './support/workspace.ts';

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
      'W OA-011 api/products/deleteProduct.yaml /summary',
    ]);

    const bundle = await ws.aspec(['bundle', '--out-dir', 'dist', '--verify']);
    expect(bundle.exitCode, describeRun(bundle)).toBe(0);
  });
});
