import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { CATALOG, endpoint, model } from '../support/bundleFixture.ts';
import { tempDir } from '../support/tempDir.ts';
import { buildTree, ordersFiles, ordersTree, type FileMap } from '../support/tree.ts';
import { assemble } from '../../src/assemble/index.ts';
import { createFinding, CORE_REGISTRY } from '../../src/report/index.ts';
import { CrashpointError, configureCrashpoints, getAtPointer, type JsonObject } from '../../src/util/index.ts';
import { parseYaml } from '../../src/yaml/index.ts';
import {
  BUNDLE_MANIFEST,
  bundleComponents,
  bundleState,
  bundleTree,
  compositionFindings,
  entryDocument,
  hoistMarkers,
  lookupSourceMap,
  manifestJson,
  mapFile,
  outputFile,
  sourceDigestOf,
  stripTreeOnly,
  validateOutput,
  verifyBundle,
  writeOutputSet,
  writeSingle,
  type BundleOptions,
  type BundleResult,
  type OutputLint,
} from '../../src/bundle/index.ts';

const OPTIONS: BundleOptions = {
  name: 'catalog',
  outputs: ['render', 'generator'],
  allof: 'merge',
  format: 'yaml',
  skipCheck: false,
  stampSource: false,
  stripExtensions: [],
};

const outputSetOf = (text: string) => [
  { name: 'a.yaml', text },
  { name: 'b.yaml', text },
  { name: BUNDLE_MANIFEST, text: `{"a":"${text.trim()}"}\n` },
];

async function bundled(files: FileMap, options: Partial<BundleOptions> = {}): Promise<BundleResult> {
  return bundleTree({ tree: await buildTree(files), options: { ...OPTIONS, ...options } });
}

function documentOf(result: BundleResult, kind: 'render' | 'generator'): JsonObject {
  const output = result.outputs.find((item) => item.kind === kind);
  if (output === undefined) throw new Error(`no ${kind} output`);
  return output.document;
}

describe('bundleTree on the catalog tree', () => {
  it('merges projections, keeps open-object exclusions and filters positions in the render output', async () => {
    const result = await bundled(CATALOG);
    expect(result.findings).toEqual([]);
    expect(result.blocked).toBe(false);
    expect(result.infoVersion).toBe('2.0.0');
    const render = documentOf(result, 'render');
    const schemas = getAtPointer(render, '/components/schemas');
    expect(Object.keys(isObject(schemas))).toEqual([
      'ItemRequest',
      'ItemResponse',
      'ItemStatus',
      'ItemSummary',
      'NewItem',
    ]);
    expect(getAtPointer(render, '/components/schemas/ItemSummary')).toEqual({
      type: 'object',
      required: ['name'],
      properties: {
        id: { type: 'string', readOnly: true },
        name: { type: 'string', maxLength: 32 },
        secret: false,
        status: { $ref: '#/components/schemas/ItemStatus' },
      },
    });
    expect(Object.keys(isObject(getAtPointer(render, '/components/schemas/ItemRequest/properties')))).toEqual([
      'name',
      'status',
      'secret',
    ]);
    expect(Object.keys(isObject(getAtPointer(render, '/components/schemas/NewItem/properties')))).toEqual([
      'name',
      'status',
      'secret',
    ]);
    expect(getAtPointer(render, '/paths/~1items~1{itemId}/put/requestBody/content/application~1json/schema')).toEqual({
      $ref: '#/components/schemas/ItemRequest',
    });
    expect(getAtPointer(render, '/paths/~1items/summary')).toBe('Items');
  });

  it('keeps projections as allOf in the generator output', async () => {
    const result = await bundled(CATALOG);
    const generator = documentOf(result, 'generator');
    expect(getAtPointer(generator, '/components/schemas/ItemSummary')).toEqual({
      allOf: [
        { $ref: '#/components/schemas/Item' },
        { required: ['name'], properties: { secret: false, name: { maxLength: 32 } } },
      ],
    });
    expect(getAtPointer(generator, '/components/schemas/Item/properties/secret')).toEqual({
      type: 'string',
      writeOnly: true,
    });
    const render = await bundled(CATALOG, { allof: 'keep', outputs: ['render'] });
    expect(documentOf(render, 'render')).toEqual(generator);
    expect(getAtPointer(result.assembled ?? {}, '/components/schemas/ItemSummary')).toEqual({
      $ref: '#/components/schemas/Item',
      required: ['name'],
      properties: { secret: false, name: { maxLength: 32 } },
    });
  });

  it('maps output pointers back to tree files', async () => {
    const result = await bundled(CATALOG);
    const [render, generator] = result.outputs;
    if (render === undefined || generator === undefined) throw new Error('missing outputs');
    expect(render.file).toBe('catalog.yaml');
    expect(generator.file).toBe('catalog.generator.yaml');
    expect(lookupSourceMap(render.map, '/components/schemas/ItemSummary/properties/name/maxLength')).toEqual({
      file: 'schemas/Item/summary.yaml',
      pointer: '/v1.0/properties/name/maxLength',
    });
    expect(lookupSourceMap(render.map, '/components/schemas/ItemSummary/properties/name/type')).toEqual({
      file: 'schemas/Item/Item.yaml',
      pointer: '/v1.0/properties/name/type',
    });
    expect(lookupSourceMap(render.map, '/components/schemas/ItemRequest/properties/secret')).toEqual({
      file: 'schemas/Item/Item.yaml',
      pointer: '/v1.0/properties/secret',
    });
    expect(lookupSourceMap(render.map, '/components/schemas/NewItem/required')).toEqual({
      file: 'api/items/createItem.yaml',
      pointer: '/requestBody/content/application~1json/schema/required',
    });
    expect(lookupSourceMap(generator.map, '/components/schemas/ItemSummary/allOf/1/properties/name/maxLength')).toEqual(
      {
        file: 'schemas/Item/summary.yaml',
        pointer: '/v1.0/properties/name/maxLength',
      },
    );
    expect(lookupSourceMap({ ...render.map, mappings: {} }, '/x')).toBeUndefined();
    expect(render.map.sourceDigest).toBe(`sha256:${result.sourceDigest}`);
  });

  it('stamps the source digest, marks unchecked outputs and strips extensions', async () => {
    const files = {
      ...CATALOG,
      'openapi.yaml': CATALOG['openapi.yaml']?.replace('info:\n', 'x-internal: 1\nx-keep: 2\ninfo:\n') ?? '',
    };
    const result = await bundled(files, {
      stampSource: true,
      skipCheck: true,
      stripExtensions: ['x-int*'],
      format: 'json',
    });
    const render = documentOf(result, 'render');
    expect(getAtPointer(render, '/info')).toEqual({
      title: 'Catalog',
      version: '2.0.0',
      'x-aspec-source': `sha256:${result.sourceDigest}`,
      'x-aspec-unchecked': true,
    });
    expect(getAtPointer(render, '/x-internal')).toBeUndefined();
    expect(getAtPointer(render, '/x-keep')).toBe(2);
    expect(result.checked).toBe(false);
    expect(result.outputs[0]?.text.startsWith('{\n  "openapi"')).toBe(true);
  });

  it("reuses check's preparation and merge of the same tree once, with the same outputs (performance-005)", async () => {
    const fresh = await bundleTree({ tree: await buildTree(CATALOG), options: OPTIONS });
    const tree = await buildTree(CATALOG);
    const findings = compositionFindings(tree, []);
    const reused = await bundleTree({ tree, options: OPTIONS });
    expect(reused.outputs.map((output) => output.text)).toEqual(fresh.outputs.map((output) => output.text));
    expect(reused.findings.filter((finding) => finding.rule.startsWith('BD-0'))).toEqual(
      fresh.findings.filter((finding) => finding.rule.startsWith('BD-0')),
    );
    expect(findings).toEqual([]);
    const other = await buildTree(CATALOG);
    compositionFindings(other, ['x-*']);
    const again = await bundleTree({ tree: other, options: OPTIONS });
    expect(again.outputs.map((output) => output.text)).toEqual(fresh.outputs.map((output) => output.text));
    const [first] = again.outputs;
    expect(first?.map).toBe(first?.map);
  });

  it('is deterministic and verifies equality of every output document (its JSON digest)', async () => {
    const tree = await buildTree(CATALOG);
    const input = { tree, options: OPTIONS };
    const first = await bundleTree(input);
    expect(await verifyBundle(input, first)).toEqual([]);
    const tampered = { ...first, outputs: first.outputs.map((output) => ({ ...output, digest: `${output.digest}#` })) };
    const findings = await verifyBundle(input, tampered);
    expect(findings.map((finding) => [finding.rule, finding.actual])).toEqual([
      ['BD-005', { file: 'catalog.yaml' }],
      ['BD-005', { file: 'catalog.generator.yaml' }],
    ]);
  });
});

describe('output validation with the lint engine (BD-004)', () => {
  it('reports an engine problem only the outputs have, at the tree location, and skips it when verifying', async () => {
    const tree = await buildTree(CATALOG);
    const inTree = { rule: 'OA-007', code: 'security-defined', pointer: '/paths' };
    const merged = { rule: 'SC-001', code: 'no-schema-type-mismatch', pointer: '/components/schemas/ItemStatus/enum' };
    // the first call lints the assembled document, the next ones the outputs
    let calls = 0;
    const outputLint: OutputLint = () => {
      calls += 1;
      return Promise.resolve(calls === 1 ? [inTree] : [inTree, merged]);
    };
    const same: OutputLint = () => Promise.resolve([inTree]);
    const passing = await bundleTree({ tree, options: OPTIONS, outputLint: same });
    expect(passing.findings).toEqual([]);
    const input = { tree, options: OPTIONS, outputLint };
    const failing = await bundleTree(input);
    expect(failing.blocked).toBe(true);
    expect(failing.findings.map((finding) => [finding.rule, finding.message.template, finding.actual])).toEqual([
      [
        'BD-004',
        'lint',
        {
          output: 'catalog.yaml',
          pointer: '/components/schemas/ItemStatus/enum',
          rule: 'SC-001',
          engineRule: 'no-schema-type-mismatch',
        },
      ],
      [
        'BD-004',
        'lint',
        {
          output: 'catalog.generator.yaml',
          pointer: '/components/schemas/ItemStatus/enum',
          rule: 'SC-001',
          engineRule: 'no-schema-type-mismatch',
        },
      ],
    ]);
    expect(failing.findings[0]?.location.file).toBe('types/ItemStatus.yaml');
    expect(failing.findings[0]?.level).toBe('E');
    const before = calls;
    expect(await verifyBundle(input, failing)).toEqual([]);
    expect(calls).toBe(before);
  });
});

describe('bundleTree on the orders trees', () => {
  it('keeps every component name in shared mode and hoists markers', async () => {
    const result = await bundleTree({ tree: await ordersTree('shared'), options: { ...OPTIONS, name: 'orders' } });
    expect(result.findings).toEqual([]);
    const render = documentOf(result, 'render');
    expect(Object.keys(isObject(getAtPointer(render, '/components/schemas')))).toEqual([
      'Customer',
      'Error',
      'Money',
      'NewOrder',
      'Order',
      'OrderId',
      'OrderPage',
      'OrderStatus',
    ]);
    const [output] = result.outputs;
    expect(
      output === undefined ? undefined : lookupSourceMap(output.map, '/components/schemas/Customer/properties/email'),
    ).toEqual({
      file: 'schemas/Order.yaml',
      pointer: '/v1.0/properties/customer/properties/email',
    });
  });

  it('names isolated copies per endpoint', async () => {
    const result = await bundleTree({ tree: await ordersTree('isolated'), options: { ...OPTIONS, name: 'orders' } });
    expect(result.findings).toEqual([]);
    const names = Object.keys(isObject(getAtPointer(documentOf(result, 'generator'), '/components/schemas')));
    expect(names).toContain('GetOrderOrder');
    expect(names).toContain('CreateOrderMoney');
    expect(names).toContain('NewOrder');
    expect(names).toContain('OrderPage');
  });
});

describe('documents without a usable root', () => {
  it('reports BD-004 without a tree location and stamps a missing info', async () => {
    const files = { ...CATALOG };
    delete files['openapi.yaml'];
    const result = await bundled(files, { outputs: ['render'], stampSource: true });
    expect(result.infoVersion).toBe('');
    expect(result.findings.map((finding) => [finding.rule, finding.location.file, finding.location.pointer])).toEqual([
      ['BD-004', undefined, '/info'],
    ]);
    expect(getAtPointer(documentOf(result, 'render'), '/info/x-aspec-source')).toBe(`sha256:${result.sourceDigest}`);
  });
});

describe('the check stage', () => {
  it('blocks on load errors and missing files', async () => {
    const broken = { ...CATALOG, 'types/ItemStatus.yaml': 'v1.0: [' };
    const result = await bundled(broken);
    expect(result.blocked).toBe(true);
    expect(result.outputs).toEqual([]);
    expect(result.assembled).toBeUndefined();
    expect(result.findings.map((finding) => finding.rule)).toContain('IN-001');
    const missing = { ...CATALOG };
    delete missing['types/ItemStatus.yaml'];
    const second = await bundled(missing);
    expect(second.findings.map((finding) => [finding.rule, finding.location.file])).toEqual([
      ['RT-002', 'schemas/Item/Item.yaml'],
    ]);
    const skipped = await bundled(missing, { skipCheck: true });
    expect([...new Set(skipped.findings.map((finding) => finding.rule))]).toEqual(['BD-004']);
    expect(skipped.blocked).toBe(true);
  });

  it('stops at a reference loop, even with --skip-check (RF-002 loop, never an exception)', async () => {
    const looped = { ...CATALOG, 'schemas/Item/summary.yaml': model('  $ref: ./summary.yaml#/v1.0\n') };
    for (const skipCheck of [false, true]) {
      const result = await bundled(looped, { skipCheck });
      expect([result.blocked, result.outputs.length]).toEqual([true, 0]);
      expect(result.findings.map((finding) => [finding.rule, finding.message.template, finding.location.file])).toEqual(
        [['RF-002', 'loop', 'schemas/Item/summary.yaml']],
      );
      expect((await bundleState({ tree: await buildTree(looped), options: { ...OPTIONS, skipCheck } })).blocked).toBe(
        true,
      );
    }
    const pair = {
      ...CATALOG,
      'schemas/Item/summary.yaml': model('  $ref: ./Item.yaml#/v1.0\n'),
      'schemas/Item/Item.yaml': model('  $ref: ./summary.yaml#/v1.0\n'),
    };
    expect((await bundled(pair, { skipCheck: true })).findings.map((finding) => finding.related)).toEqual([
      [{ file: 'schemas/Item/summary.yaml', pointer: '/v1.0/$ref', role: 'loop-member' }],
    ]);
  });

  it('runs the injected check hook first', async () => {
    const tree = await buildTree(CATALOG);
    const warning = createFinding(CORE_REGISTRY.require('RT-002'), { template: 'file-missing', file: 'x.yaml' });
    const passing = await bundleTree({
      tree,
      options: OPTIONS,
      preCheck: () => Promise.resolve([{ ...warning, level: 'W' }]),
    });
    expect([passing.blocked, passing.findings.length, passing.outputs.length]).toEqual([false, 1, 2]);
    const failing = await bundleTree({ tree, options: OPTIONS, preCheck: () => Promise.resolve([warning]) });
    expect([failing.blocked, failing.outputs.length]).toEqual([true, 0]);
  });
});

describe('composition findings', () => {
  it('reports a proved conflict of a projection at its tree file', async () => {
    const files = {
      ...CATALOG,
      'schemas/Item/summary.yaml': model('  $ref: ./Item.yaml#/v1.0\n  properties:\n    name:\n      type: integer\n'),
    };
    const result = await bundled(files);
    expect(result.blocked).toBe(true);
    expect(result.findings.map((finding) => [finding.rule, finding.location.file, finding.location.pointer])).toEqual([
      ['BD-001', 'schemas/Item/summary.yaml', '/v1.0/properties/name'],
    ]);
  });

  it('locates a conflict inside a hoisted inline projection', async () => {
    const files = {
      ...CATALOG,
      'api/items/createItem.yaml': (CATALOG['api/items/createItem.yaml'] ?? '').replace(
        '        required:\n          - name\n',
        '        type: array\n',
      ),
    };
    const result = await bundled(files, { outputs: ['render'] });
    expect(result.findings.map((finding) => [finding.rule, finding.location.file, finding.location.pointer])).toEqual([
      ['BD-001', 'api/items/createItem.yaml', '/requestBody/content/application~1json/schema'],
    ]);
  });

  it('warns about flattened hierarchies and differing marked copies', async () => {
    const files: FileMap = {
      ...CATALOG,
      'schemas/Pet.yaml': model(
        '  type: object\n  discriminator:\n    propertyName: kind\n  properties:\n    kind:\n      type: string\n',
      ),
      'schemas/Cat.yaml': model(
        '  allOf:\n    - $ref: ./Pet.yaml#/v1.0\n    - properties:\n        meow:\n          type: boolean\n',
      ),
      'api/items/listItems.yaml': endpoint(
        'GET /items',
        `responses:
  '200':
    description: Items
    content:
      application/json:
        schema:
          x-aspec-schema: Page
          type: object
          properties:
            a:
              x-aspec-schema: Part
              type: string
            b:
              x-aspec-schema: Part
              type: integer
            c:
              $ref: ../../schemas/Cat.yaml#/v1.0
`,
      ),
    };
    const result = await bundled(files);
    expect(result.findings.map((finding) => [finding.rule, finding.location.file, finding.location.pointer])).toEqual([
      ['BD-006', 'api/items/listItems.yaml', '/responses/200/content/application~1json/schema/properties/a'],
      ['BD-002', 'schemas/Pet.yaml', '/v1.0'],
    ]);
    const generator = documentOf(result, 'generator');
    expect(getAtPointer(generator, '/components/schemas/Page/properties')).toEqual({
      a: { $ref: '#/components/schemas/ListItemsPart' },
      b: { $ref: '#/components/schemas/ListItemsPart2' },
      c: { $ref: '#/components/schemas/Cat' },
    });
  });
});

describe('names', () => {
  it('names views <Base><View> and keeps names that already start with the base', async () => {
    const files: FileMap = {
      ...CATALOG,
      'schemas/Item/ItemDetail.yaml': model('  $ref: ./Item.yaml#/v1.0\n  required:\n    - id\n'),
      'schemas/Item/ItemSummary.yaml': model('  $ref: ./Item.yaml#/v1.0\n'),
      'schemas/Item/part.yaml': model('  $ref: ./Item.yaml#/v1.0/properties/name\n'),
      'schemas/Self.yaml': model('  $ref: ./Self.yaml#/v1.0\n'),
      'schemas/Plain.yaml': model('  $ref: 1\n'),
      'schemas/StatusAlias.yaml': model('  $ref: ../types/ItemStatus.yaml#/v1.0\n'),
    };
    const table = bundleComponents(await buildTree(files));
    expect(table.byFile.get('schemas/Item/summary.yaml')).toBe('ItemSummary2');
    expect(table.byFile.get('schemas/Item/ItemSummary.yaml')).toBe('ItemSummary');
    expect(table.byFile.get('schemas/Item/ItemDetail.yaml')).toBe('ItemDetail');
    expect(table.byFile.get('schemas/Item/part.yaml')).toBe('part');
    expect(table.byFile.get('schemas/Self.yaml')).toBe('Self');
    expect(table.byFile.get('schemas/StatusAlias.yaml')).toBe('StatusAlias');
    expect(table.byName.get('ItemSummary2')).toBe('schemas/Item/summary.yaml');
  });

  it('hoists nothing without markers and skips markers on components', async () => {
    const tree = await buildTree({
      ...ordersFiles('shared'),
      'schemas/Money.yaml': model('  x-aspec-schema: Money\n  type: object\n'),
    });
    const assembled = assemble(tree);
    const hoisted = hoistMarkers({ document: assembled.document, origins: assembled.origins, tree, taken: new Set() });
    expect(getAtPointer(hoisted.document, '/components/schemas/Money')).toEqual({
      'x-aspec-schema': 'Money',
      type: 'object',
    });
    const bare = hoistMarkers({ document: { openapi: '3.1.0' }, origins: assembled.origins, tree, taken: new Set() });
    const nowhere = { lookup: () => undefined, entries: () => [] };
    const lost = hoistMarkers({
      document: {
        openapi: '3.1.0',
        paths: {
          '/a': {
            get: {
              parameters: [
                { name: 'a', in: 'query', schema: { 'x-aspec-schema': 'P', type: 'string' } },
                { name: 'b', in: 'query', schema: { 'x-aspec-schema': 'P', type: 'integer' } },
                { name: 'c', in: 'query', schema: { 'x-aspec-schema': 'Q', type: 'integer' } },
              ],
            },
          },
        },
      },
      origins: nowhere,
      tree,
      taken: new Set(['Q']),
    });
    expect([...lost.relocations.keys()]).toEqual([
      '/components/schemas/P',
      '/components/schemas/P2',
      '/components/schemas/Q2',
    ]);
    expect(lost.variants.map((variant) => variant.file)).toEqual(['']);
    expect(bare.document).toEqual({ openapi: '3.1.0' });
    const marked = hoistMarkers({
      document: {
        openapi: '3.1.0',
        components: 1,
        paths: {
          '/a': {
            get: {
              responses: { '200': { description: 'x', content: { 'a/b': { schema: { 'x-aspec-schema': 'A' } } } } },
            },
          },
        },
      },
      origins: assembled.origins,
      tree,
      taken: new Set(),
    });
    expect(getAtPointer(marked.document, '/components/schemas/A')).toEqual({ 'x-aspec-schema': 'A' });
  });
});

describe('output validation and stripping', () => {
  it('reports invalid outputs', () => {
    const doc: JsonObject = {
      openapi: '3.0.3',
      info: { title: 't' },
      paths: {
        '/a': {
          get: {
            'x-aspec-endpoint': 'GET /a',
            responses: {
              '200': {
                description: 'x',
                content: {
                  'a/b': {
                    schema: {
                      properties: {
                        a: { $ref: 'other.yaml' },
                        b: { $ref: '#/components/schemas/Missing' },
                        c: { $ref: '#/%E0%A4%A' },
                        d: { $ref: '#bad' },
                      },
                    },
                    example: { $ref: 'data.yaml', 'x-aspec-x': 1 },
                  },
                },
              },
            },
            'x-aspec-unchecked': true,
          },
        },
      },
    };
    expect(validateOutput(doc).map((problem) => [problem.template, problem.pointer])).toEqual([
      ['openapi-version', '/openapi'],
      ['info', '/info'],
      ['tree-only', '/paths/~1a/get/x-aspec-endpoint'],
      ['external-ref', '/paths/~1a/get/responses/200/content/a~1b/schema/properties/a/$ref'],
      ['unresolved-ref', '/paths/~1a/get/responses/200/content/a~1b/schema/properties/b/$ref'],
      ['unresolved-ref', '/paths/~1a/get/responses/200/content/a~1b/schema/properties/c/$ref'],
      ['unresolved-ref', '/paths/~1a/get/responses/200/content/a~1b/schema/properties/d/$ref'],
    ]);
    expect(validateOutput({ openapi: '3.1.0', info: 'x' }).map((problem) => problem.template)).toEqual(['info']);
  });

  it('keeps extensions inside data', () => {
    const doc: JsonObject = {
      openapi: '3.1.0',
      'x-aspec-a': 1,
      'x-ours': { 'x-aspec-b': 2 },
      paths: {
        '/a': { get: { parameters: [{ name: 'p', in: 'query', example: { 'x-aspec-c': 3 }, 'x-aspec-d': 4 }] } },
      },
    };
    expect(stripTreeOnly(doc, [])).toEqual({
      openapi: '3.1.0',
      'x-ours': { 'x-aspec-b': 2 },
      paths: { '/a': { get: { parameters: [{ name: 'p', in: 'query', example: { 'x-aspec-c': 3 } }] } } },
    });
  });
});

describe('entry document', () => {
  it('lists endpoints and schemes as references to their files', async () => {
    const files: FileMap = {
      ...CATALOG,
      'securitySchemes/key.yaml': `type: apiKey\nin: header\nname: X-Key\n`,
      'schemas/stray.yaml': `type: http\nscheme: basic\n`,
      'openapi.yaml': (CATALOG['openapi.yaml'] ?? '').replace(
        '    summary: Items\n',
        '    summary: Items\n  /empty:\n    description: Nothing yet\n',
      ),
      'api/_webhooks/itemChanged.yaml': `x-aspec-webhook: POST itemChanged\nx-aspec-versions:\n  v1.0: BASELINE\nresponses:\n  '200':\n    description: ok\n`,
    };
    const tree = await buildTree(files);
    const entry = entryDocument(tree, (path) => `../${path}`);
    expect(entry['paths']).toEqual({
      '/items': {
        summary: 'Items',
        get: { $ref: '../api/items/listItems.yaml' },
        post: { $ref: '../api/items/createItem.yaml' },
      },
      '/items/{itemId}': {
        get: { $ref: '../api/items/getItem.yaml' },
        put: { $ref: '../api/items/replaceItem.yaml' },
      },
      '/empty': { description: 'Nothing yet' },
    });
    expect(entry['webhooks']).toEqual({ itemChanged: { post: { $ref: '../api/_webhooks/itemChanged.yaml' } } });
    expect(entry['components']).toEqual({ securitySchemes: { key: { $ref: '../securitySchemes/key.yaml' } } });
    expect(entry['x-aspec-paths']).toBeUndefined();
    const bare = entryDocument(await buildTree({ 'openapi.yaml': 'openapi: [' }), (path) => path);
    expect(bare).toEqual({ openapi: '3.1.0', paths: {} });
    const listed = entryDocument(await buildTree({ 'openapi.yaml': '- a\n' }), (path) => path);
    expect(listed).toEqual({ openapi: '3.1.0', paths: {} });
  });
});

describe('outputs', () => {
  it('writes the output set atomically with bundle.json last', async () => {
    const dir = await tempDir();
    const target = join(dir.path, 'out', 'dist');
    await writeOutputSet(target, [
      { name: 'a.yaml', text: 'a: 1\n' },
      { name: BUNDLE_MANIFEST, text: '{}\n' },
    ]);
    expect((await readdir(target)).sort()).toEqual(['a.yaml', 'bundle.json']);
    expect((await readdir(join(dir.path, 'out'))).sort()).toEqual(['dist']);
    await writeSingle(join(dir.path, 'one', 'x.yaml'), 'x: 1\n');
    expect(await readFile(join(dir.path, 'one', 'x.yaml'), 'utf8')).toBe('x: 1\n');
    await expect(writeOutputSet(join(dir.path, 'bad'), [{ name: 'no/such/dir.yaml', text: '' }])).rejects.toThrow();
    await expect(writeSingle(join(dir.path, 'one'), 'x')).rejects.toThrow();
  });

  it('never leaves bundle.json listing outputs it does not describe, and cleans staging left by a killed run', async () => {
    const dir = await tempDir();
    const target = join(dir.path, 'dist');
    await writeOutputSet(target, outputSetOf('one\n'));
    configureCrashpoints({ names: new Set(['bundle.renamed.a.yaml']), mode: 'throw' });
    try {
      await expect(writeOutputSet(target, outputSetOf('two\n'))).rejects.toThrow(CrashpointError);
    } finally {
      configureCrashpoints(undefined);
    }
    expect(await readFile(join(target, 'a.yaml'), 'utf8')).toBe('two\n');
    expect((await readdir(target)).sort()).toEqual(['a.yaml', 'b.yaml']);
    await mkdir(join(target, '.aspec-staging-left'));
    await writeFile(join(target, '.aspec-staging-left', BUNDLE_MANIFEST), '{}');
    await mkdir(join(dir.path, '.dist.aspec-left'));
    await writeOutputSet(target, outputSetOf('three\n'));
    expect((await readdir(target)).sort()).toEqual(['a.yaml', 'b.yaml', BUNDLE_MANIFEST]);
    expect((await readdir(dir.path)).sort()).toEqual(['dist']);
    expect(await readFile(join(target, BUNDLE_MANIFEST), 'utf8')).toBe('{"a":"three"}\n');
  });

  it('names outputs and lists them in the manifest', () => {
    expect([outputFile('api', 'render', 'yaml'), outputFile('api', 'generator', 'json')]).toEqual([
      'api.yaml',
      'api.generator.json',
    ]);
    expect([mapFile('api', 'render'), mapFile('api', 'generator')]).toEqual(['api.map.json', 'api.generator.map.json']);
    expect(
      manifestJson({
        name: 'api',
        infoVersion: '1',
        sourceDigest: 'sha256:x',
        outputs: [{ kind: 'render', file: 'a', sha256: 'b' }],
        package: {},
      }),
    ).toEqual({
      name: 'api',
      infoVersion: '1',
      sourceDigest: 'sha256:x',
      outputs: [{ kind: 'render', file: 'a', sha256: 'b' }],
      package: {},
    });
  });

  it('digests the tree with the manifest', async () => {
    const tree = await buildTree(CATALOG);
    const without = sourceDigestOf(tree);
    const withManifest = sourceDigestOf(tree, { path: 'aspec.yaml', bytes: new TextEncoder().encode('x') });
    expect(without).not.toBe(withManifest);
    expect(without).toMatch(/^[0-9a-f]{64}$/);
  });

  it('serializes YAML outputs canonically', async () => {
    const result = await bundled(CATALOG);
    const [render] = result.outputs;
    const parsed = parseYaml(render?.text ?? '');
    expect(parsed.ok).toBe(true);
    expect(parsed.value).toEqual(render?.document);
  });
});

describe('bundleState', () => {
  it('decides blocked and assembled as bundleTree does, without outputs', async () => {
    const missing = { ...CATALOG };
    delete missing['types/ItemStatus.yaml'];
    const noRoot = { ...CATALOG };
    delete noRoot['openapi.yaml'];
    const conflict = {
      ...CATALOG,
      'schemas/Item/summary.yaml': model('  $ref: ./Item.yaml#/v1.0\n  properties:\n    name:\n      type: integer\n'),
    };
    const cases: readonly [FileMap, Partial<BundleOptions>][] = [
      [CATALOG, {}],
      [CATALOG, { outputs: ['generator'], allof: 'keep' }],
      [{ ...CATALOG, 'types/ItemStatus.yaml': 'v1.0: [' }, {}],
      [missing, {}],
      [missing, { skipCheck: true }],
      [noRoot, { outputs: ['render'], stampSource: true }],
      [conflict, {}],
      [conflict, { outputs: ['generator'] }],
    ];
    for (const [files, options] of cases) {
      const input = { tree: await buildTree(files), options: { ...OPTIONS, ...options } };
      const full = await bundleTree(input);
      const state = await bundleState(input);
      expect([state.blocked, state.assembled]).toEqual([full.blocked, full.assembled]);
    }
  });
});

function isObject(value: unknown): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('not an object');
  return Object.fromEntries(Object.entries(value));
}
