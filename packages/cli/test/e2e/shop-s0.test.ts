/**
 * S0 of the e2e scenario (test/e2e/SCENARIO.md): the shop contract (OpenAPI 3.0.3, 20 operations) imported on `master`
 * with the built CLI in shared mode, checked, bundled, committed, pushed and tagged `v1.0.0`, through a bare origin and
 * a working clone.
 */
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { lintAssembled } from '../../src/lint/index.ts';
import { getAtPointer, isJsonObject, type Json, type JsonObject } from '../../src/util/index.ts';
import { GENERATED_HEADER, parseYaml } from '../../src/yaml/index.ts';
import { runBaseline, type Baseline } from './support/baseline.ts';
import { expectGolden } from './support/golden.ts';
import { findingLines } from './support/report.ts';
import { createWorkspace, type Workspace } from './support/workspace.ts';

/** The tree `init` writes for the shop contract (AD §4.1 layout, AD §8.4 placement in shared mode). */
const TREE_FILES = [
  'api/customers/createCustomer.yaml',
  'api/customers/deleteCustomer.yaml',
  'api/customers/getCustomer.yaml',
  'api/customers/listCustomers.yaml',
  'api/customers/updateCustomer.yaml',
  'api/orders/cancel/cancelOrder.yaml',
  'api/orders/createOrder.yaml',
  'api/orders/getOrder.yaml',
  'api/orders/listOrders.yaml',
  'api/orders/payments/createOrderPayment.yaml',
  'api/orders/payments/listOrderPayments.yaml',
  'api/orders/updateOrder.yaml',
  'api/products/createProduct.yaml',
  'api/products/deleteProduct.yaml',
  'api/products/getProduct.yaml',
  'api/products/listProducts.yaml',
  'api/products/updateProduct.yaml',
  'api/stock/adjustments/adjustStock.yaml',
  'api/stock/getStockLevel.yaml',
  'api/stock/listStockLevels.yaml',
  'examples/Error.yaml',
  'openapi.yaml',
  'schemas/BankPayment.yaml',
  'schemas/CardPayment.yaml',
  'schemas/CustomerAccount.yaml',
  'schemas/Money.yaml',
  'schemas/Order.yaml',
  'schemas/Payment.yaml',
  'schemas/Product.yaml',
  'schemas/StockLevel.yaml',
  'schemas/Warehouse.yaml',
  'schemas/errors/Error.yaml',
  'securitySchemes/bearerAuth.yaml',
  'types/Currency.yaml',
  'types/OrderId.yaml',
  'types/OrderStatus.yaml',
  'types/Sku.yaml',
];

/** Repository files besides the tree: authored, setup, and the imported contract committed before `init`. */
const OTHER_FILES = [
  '.gitattributes',
  '.gitignore',
  'CODEOWNERS',
  'aspec.yaml',
  'migrations/.gitkeep',
  'test/fixtures/shop/openapi.yaml',
];

const ROUTES = [
  'DELETE /api/v1/customers/{customerId}',
  'DELETE /api/v1/products/{sku}',
  'GET /api/v1/customers',
  'GET /api/v1/customers/{customerId}',
  'GET /api/v1/orders',
  'GET /api/v1/orders/{orderId}',
  'GET /api/v1/orders/{orderId}/payments',
  'GET /api/v1/products',
  'GET /api/v1/products/{sku}',
  'GET /api/v1/stock',
  'GET /api/v1/stock/{sku}',
  'PATCH /api/v1/orders/{orderId}',
  'POST /api/v1/customers',
  'POST /api/v1/orders',
  'POST /api/v1/orders/{orderId}/cancel',
  'POST /api/v1/orders/{orderId}/payments',
  'POST /api/v1/products',
  'POST /api/v1/stock/{sku}/adjustments',
  'PUT /api/v1/customers/{customerId}',
  'PUT /api/v1/products/{sku}',
];

/** The two lint-level problems the contract carries on purpose (SCENARIO.md "Fixture"), fixed later by T1. */
const IMPORTED_WARNINGS = [
  'W OA-011 api/products/deleteProduct.yaml /summary',
  'W SC-004 schemas/Product.yaml /v1.0/required/0',
];

const NOTE = 'Import of test/fixtures/shop/openapi.yaml (OpenAPI 3.0.3, mode shared)';

function text(tree: ReadonlyMap<string, Buffer>, path: string): string {
  const bytes = tree.get(path);
  if (bytes === undefined) throw new Error(`${path} is not in the tree`);
  return bytes.toString('utf8');
}

function yamlOf(tree: ReadonlyMap<string, Buffer>, path: string): JsonObject {
  const parsed = parseYaml(text(tree, path), { file: path });
  expect(parsed.findings, path).toEqual([]);
  if (!isJsonObject(parsed.value)) throw new Error(`${path} is not a map`);
  return parsed.value;
}

function at(value: Json, pointer: string): Json | undefined {
  return getAtPointer(value, pointer);
}

const isModelFile = (path: string): boolean => /^(schemas|types|examples)\//.test(path);
const isEndpointFile = (path: string): boolean => path.startsWith('api/');

describe('S0: baseline on master', () => {
  let ws: Workspace;
  let s0: Baseline;

  beforeAll(async () => {
    ws = await createWorkspace();
    s0 = await runBaseline(ws);
  });

  afterAll(async () => {
    await ws.remove();
  });

  it('S0.1 starts from a bare origin.git and a clone holding only the contract', async () => {
    expect((await ws.work.lsRemote()).get('refs/heads/master')).toBeDefined();
    expect(await ws.work.text(['rev-list', '--count', s0.contract])).toBe('1');
    expect(await ws.work.text(['ls-tree', '-r', '--name-only', s0.contract])).toBe('test/fixtures/shop/openapi.yaml');
  });

  it('S0.2 init writes the tree of AD §8.5 conventions and reports a passed round-trip gate', async () => {
    const report = s0.init.report;
    expect(report?.exit).toEqual({ code: 0, condition: 'success' });
    expect(report?.counts.byLevel).toMatchObject({ E: 0, N: 0, W: 0 });
    expect(report?.data).toMatchObject({
      mode: 'shared',
      sourceVersion: '3.0.3',
      status: 'committed',
      gate: { equal: true, differences: 0 },
      statistics: { endpoints: 20 },
      git: { wrapper: 'aspec/merge-driver.sh' },
    });
    expect([...s0.initTree.keys()]).toEqual([...TREE_FILES, ...OTHER_FILES].sort());
    await expectGolden('s0/init.md', ws.normalizer.apply(await readFile(ws.reportPath('s0/init.md'), 'utf8')));
  });

  it('S0.2 every generated file has the header, model files v1.0 + BASELINE, endpoints x-aspec-versions', () => {
    for (const path of TREE_FILES) {
      expect(text(s0.initTree, path).startsWith(`${GENERATED_HEADER}\n`), path).toBe(true);
      const value = yamlOf(s0.initTree, path);
      if (isModelFile(path)) {
        expect(Object.keys(value), path).toEqual(['v1.0', 'migrations']);
        expect(at(value, '/migrations/v1.0/tag'), path).toBe('BASELINE');
        expect(at(value, '/migrations/v1.0/note'), path).toEqual(expect.stringContaining(NOTE));
      }
      if (isEndpointFile(path)) {
        expect(Object.keys(value).slice(0, 2), path).toEqual(['x-aspec-endpoint', 'x-aspec-versions']);
        expect(value['x-aspec-versions'], path).toEqual({ 'v1.0': 'BASELINE' });
      }
    }
    const routes = TREE_FILES.filter(isEndpointFile).map((path) => yamlOf(s0.initTree, path)['x-aspec-endpoint']);
    expect(routes.map((route) => (typeof route === 'string' ? route : '')).sort()).toEqual(ROUTES);
    for (const path of ['aspec.yaml', 'migrations/.gitkeep'])
      expect(text(s0.initTree, path).startsWith('#'), path).toBe(false);
  });

  it('S0.2 references into model files name #/v1.0', () => {
    const modelRef = /(?:schemas|types|examples)\/[^\s#'"]+\.yaml(#\S*)?/g;
    for (const path of TREE_FILES) {
      for (const match of text(s0.initTree, path).matchAll(modelRef))
        expect(match[1]?.startsWith('#/v1.0'), `${path}: ${match[0]}`).toBe(true);
    }
  });

  it('S0.2 places the components by the shared-mode rules', () => {
    const order = yamlOf(s0.initTree, 'schemas/Order.yaml');
    expect(at(order, '/v1.0/properties/customer/x-aspec-schema')).toBe('Customer');
    expect(at(order, '/v1.0/properties/lines/items/x-aspec-schema')).toBe('OrderLine');
    expect(at(order, '/v1.0/properties/note')).toEqual({
      description: 'Note from the customer',
      type: ['string', 'null'],
      maxLength: 500,
      examples: ['Leave the parcel with the concierge.'],
    });
    expect(at(order, '/v1.0/properties/total/$ref')).toBe('./Money.yaml#/v1.0');
    expect(at(order, '/migrations/v1.0/note')).toBe(
      `${NOTE}, component Order; Customer inline (one user); OrderLine inline (one user)`,
    );
    expect(at(yamlOf(s0.initTree, 'schemas/Warehouse.yaml'), '/v1.0/properties/zip')).toEqual({
      description: 'Postal code',
      type: 'string',
    });
    expect(at(yamlOf(s0.initTree, 'schemas/Payment.yaml'), '/v1.0/discriminator')).toEqual({
      propertyName: 'method',
      mapping: { BankPayment: './BankPayment.yaml#/v1.0', CardPayment: './CardPayment.yaml#/v1.0' },
    });
    expect(at(yamlOf(s0.initTree, 'schemas/Money.yaml'), '/v1.0/properties/amount/exclusiveMinimum')).toBe(0);
    const create = yamlOf(s0.initTree, 'api/orders/createOrder.yaml');
    expect(at(create, '/requestBody/content/application~1json/schema')).toEqual({
      $ref: '../../schemas/Order.yaml#/v1.0',
      description: 'The order to place; read-only fields are ignored',
    });
    expect(at(create, '/responses/400/content/application~1json/examples/InvalidField')).toEqual({
      $ref: '../../examples/Error.yaml#/v1.0/InvalidField',
    });
    const list = yamlOf(s0.initTree, 'api/orders/listOrders.yaml');
    expect(at(list, '/parameters/2')).toMatchObject({ name: 'limit', in: 'query' });
    expect(at(list, '/responses/200/content/application~1json/schema/x-aspec-schema')).toBe('OrderPage');
  });

  it('S0.2 writes the manifest, an empty migrations/ folder and the repository setup', () => {
    expect(yamlOf(s0.initTree, 'aspec.yaml')).toEqual({
      format: 1,
      name: 'shop',
      apiFolder: '/api',
      stripApiPathPrefix: '/api/{version}/',
      sharing: 'shared',
      init: { input: 'test/fixtures/shop/openapi.yaml', sourceDialect: '3.0' },
    });
    expect(text(s0.initTree, 'migrations/.gitkeep')).toBe('');
    const attributes = text(s0.initTree, '.gitattributes');
    for (const line of [
      '/aspec.yaml merge=aspec text eol=lf',
      '/api/**/*.yaml merge=aspec text eol=lf',
      '/schemas/**/*.yaml merge=aspec text eol=lf',
      '/migrations/*.yaml merge=aspec text eol=lf',
      '/migrations.yaml merge=union text eol=lf',
    ])
      expect(attributes.split('\n')).toContain(line);
    expect(text(s0.initTree, 'CODEOWNERS').split('\n')).toEqual(
      expect.arrayContaining(['/aspec.yaml @team/api', '/schemas/ @team/api', '/types/ @team/api']),
    );
    expect(text(s0.initTree, '.gitignore').split('\n')).toEqual(expect.arrayContaining(['dist/', '.aspec/']));
  });

  it('S0.3 git install and git doctor pass', () => {
    expect(s0.install.report?.exit.code).toBe(0);
    expect(s0.doctor.report?.data).toMatchObject({ attributes: 'ok', test: 'merged' });
    expect(s0.doctor.report?.counts.total).toBe(0);
  });

  it('S0.4 check reports only the two imported lint findings, as warnings', () => {
    const report = s0.check.report;
    expect(report?.exit).toEqual({ code: 0, condition: 'success' });
    expect(report === undefined ? [] : findingLines(report)).toEqual(IMPORTED_WARNINGS);
  });

  it('S0.4 check gives the same report from the cache (.aspec/cache) and with --no-cache (AD §11.2)', async () => {
    const warm = await ws.aspec(['check'], { reports: { json: 's0/check-warm.json' } });
    const uncached = await ws.aspec(['check', '--no-cache'], { reports: { json: 's0/check-no-cache.json' } });
    expect(await readdir(join(ws.work.dir, '.aspec', 'cache'))).toEqual(['engine', 'values']);
    // the same run but for the arguments: the report file and --no-cache
    const warmText = (await readFile(ws.reportPath('s0/check-warm.json'), 'utf8')).replace('check-warm.json', '<file>');
    const uncachedText = (await readFile(ws.reportPath('s0/check-no-cache.json'), 'utf8'))
      .replace('check-no-cache.json', '<file>')
      .replace(/,\n\s*"--no-cache"/, '');
    expect(uncachedText).toBe(warmText);
    expect([warm.exitCode, uncached.exitCode]).toEqual([0, 0]);
  });

  it('S0.5 bundle --verify writes valid OpenAPI 3.1 outputs, byte-identical on a second run', async () => {
    const [first, second] = s0.dist;
    expect([...first.keys()]).toEqual(['bundle.json', 'shop.generator.yaml', 'shop.yaml']);
    expect([...second]).toEqual([...first]);
    expect(s0.bundle.report?.findings.map((finding) => finding.rule).sort()).toEqual(['OA-011', 'SC-004']);
    for (const output of ['shop.yaml', 'shop.generator.yaml']) {
      const document = parseYaml(first.get(output)?.toString('utf8') ?? '', { file: output });
      if (!isJsonObject(document.value)) throw new Error(`${output} is not a document`);
      expect(document.value['openapi'], output).toBe('3.1.0');
      expect(at(document.value, '/info/title'), output).toBe('Shop');
      const problems = await lintAssembled(document.value);
      // the two imported problems, nothing else: the outputs are valid OpenAPI 3.1 for Redocly's struct rules
      expect(problems.map((problem) => `${problem.code} ${problem.pointer}`).sort(), output).toEqual([
        'no-required-schema-properties-undefined /components/schemas/Product/required/0',
        'operation-summary /paths/~1api~1v1~1products~1{sku}/delete/summary',
      ]);
    }
  });

  it('S0.6 commits init on master, pushes it and tags v1.0.0', async () => {
    const remote = await ws.work.lsRemote();
    expect(remote.get('refs/heads/master')).toBe(s0.initCommit);
    expect(remote.get('refs/tags/v1.0.0^{}')).toBe(s0.initCommit);
    expect(await ws.work.text(['rev-parse', 'HEAD^'])).toBe(s0.contract);
    expect(await ws.work.status()).toEqual([]);
    const committed = await ws.work.text(['ls-tree', '-r', '--name-only', 'HEAD']);
    expect(committed.split('\n')).toEqual([...TREE_FILES, ...OTHER_FILES].sort());
    expect(await readFile(join(ws.work.dir, 'dist/shop.yaml'), 'utf8')).toContain('openapi: 3.1.0');
  });
});
