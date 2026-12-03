import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { normalized, reviewHistory, type ReviewHistory } from '../../test/support/review.ts';
import { memoryStore, ordersFiles, type FileMap } from '../../test/support/tree.ts';
import { createFinding, CORE_REGISTRY } from '../report/index.ts';
import {
  diffSides,
  emptySide,
  entryOf,
  renderChangelogMarkdown,
  loadRevision,
  loadSide,
  renderDiffMarkdown,
  type DiffReport,
  type Side,
} from './index.ts';

async function sides(files: { base: FileMap; head: FileMap }): Promise<{ base: Side; head: Side }> {
  return {
    base: await loadSide(memoryStore(files.base), { rev: 'base' }),
    head: await loadSide(memoryStore(files.head), { rev: 'head' }),
  };
}

async function diffOf(base: FileMap, head: FileMap): Promise<DiffReport> {
  return diffSides(await sides({ base, head }));
}

function replaced(files: FileMap, path: string, from: string, to: string): FileMap {
  const text = files[path];
  if (text === undefined || !text.includes(from)) throw new Error(`cannot edit ${path}`);
  return { ...files, [path]: text.replace(from, to) };
}

describe('diff over a migration history', () => {
  let history: ReviewHistory;
  let full: DiffReport;

  beforeAll(async () => {
    history = await reviewHistory();
    const base = await loadRevision(history.repo, history.init);
    const head = await loadRevision(history.repo, history.shop3);
    full = diffSides({ base, head });
  });

  it('renders the whole range (golden Markdown and JSON)', async () => {
    await expect(normalized(renderDiffMarkdown(full), history)).toMatchFileSnapshot('./__golden__/diff.md');
    await expect(normalized(`${JSON.stringify(full, null, 2)}\n`, history)).toMatchFileSnapshot(
      './__golden__/diff.json',
    );
  });

  it('does not show a derived route index update of openapi.yaml as a document change', async () => {
    const diff = diffSides({
      base: await loadRevision(history.repo, history.shop1),
      head: await loadRevision(history.repo, history.shop2),
    });
    expect(diff.document).toEqual({ changes: [], files: [], index: ['openapi.yaml'] });
    expect(diff.unclassified).toEqual([]);
    const md = renderDiffMarkdown(diff);
    expect(md).not.toContain('#### Document');
    expect(md).not.toContain('- Files: `openapi.yaml`');
  });

  it('assigns every changed file, node and API change to a section (section 9 empty)', async () => {
    const steps = [history.init, history.shop1, history.shop2, history.shop3];
    for (const [index, base] of steps.slice(0, -1).entries()) {
      const head = steps[index + 1] ?? base;
      const diff = diffSides({
        base: await loadRevision(history.repo, base),
        head: await loadRevision(history.repo, head),
      });
      expect(diff.unclassified).toEqual([]);
      expect(diff.status).toBe('complete');
    }
    expect(full.unclassified).toEqual([]);
    expect(Object.keys(full.ledger.sections)).toEqual(expect.arrayContaining(['endpoints', 'models']));
  });

  it('covers each section of AD §13.1', () => {
    expect(full.verdict).toMatchObject({
      highestClass: 'risky',
      approvalRequired: true,
      policyApprovalRequired: true,
      codeOwnerRequired: true,
    });
    expect(full.migrations.items.map((item) => item.tag)).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3']);
    expect(full.policy.map((item) => item.type)).toEqual(['manifest', 'marker-removed']);
    expect(full.models).toMatchObject([
      { file: 'types/OrderStatus.yaml', before: 'v1.0', after: 'v2.0', move: 'major' },
    ]);
    const money = full.groups.find((group) => group.name === 'Money');
    expect(money?.change?.members).toHaveLength(2);
    expect(money?.diverging[0]?.members[0]?.operationId).toBe('fetchOrder');
    expect(money?.notUpdated[0]?.operationId).toBe('listOrders');
    expect(full.renames).toMatchObject([{ kind: 'operation', from: 'getOrder', to: 'fetchOrder' }]);
    expect(full.decisions).toMatchObject([{ migration: 'SHOP-3', conflict: 'c0ffee000001', take: 'target' }]);
  });

  it('reports added and removed endpoints step by step', async () => {
    const two = diffSides({
      base: await loadRevision(history.repo, history.shop1),
      head: await loadRevision(history.repo, history.shop2),
    });
    expect(two.verdict.endpoints).toEqual({ added: 1, removed: 0, changed: 3, deprecated: 1 });
    expect(two.endpoints.find((item) => item.status === 'added')).toMatchObject({
      route: 'DELETE /orders/{orderId}',
      versions: [{ version: 'v1.0', tag: 'SHOP-2' }],
    });
    const three = diffSides({
      base: await loadRevision(history.repo, history.shop2),
      head: await loadRevision(history.repo, history.shop3),
    });
    expect(three.verdict.endpoints.removed).toBe(1);
    expect(three.endpoints.find((item) => item.operationId === 'listOrders')?.status).toBe('tree-only');
    expect(renderDiffMarkdown(three)).toContain('- No API change, only version and reference updates: `listOrders`');
  });

  it('lists RV-016 findings first when the verification ran', async () => {
    const base = await loadRevision(history.repo, history.init);
    const head = await loadRevision(history.repo, history.shop1);
    const finding = createFinding(CORE_REGISTRY.require('RT-002'), {
      template: 'file-missing',
      file: 'api/orders/getOrder.yaml',
      pointer: '/summary',
    });
    const flagged = diffSides({ base, head, recorded: [finding] });
    expect(flagged.migrations.recorded).toEqual({ computed: true, findings: 1 });
    const md = renderDiffMarkdown(flagged, { findings: [finding] });
    expect(md).toContain('- **error** RT-002: `api/orders/getOrder.yaml` `/summary` not covered by a migration.');
    const clean = renderDiffMarkdown(diffSides({ base, head, recorded: [] }));
    expect(clean).toContain('Recorded-change verification (RV-016): passed.');
    const bare = createFinding(CORE_REGISTRY.require('RT-002'), { template: 'file-missing' });
    expect(renderDiffMarkdown(flagged, { findings: [bare] })).toContain(
      '- **error** RT-002: not covered by a migration.',
    );
  });
});

describe('diff of shared-mode trees', () => {
  const base = ordersFiles('shared');

  it('classifies model fields, cascades, renames and document changes', async () => {
    const orderV11 = replaced(base, 'schemas/Order.yaml', 'v1.0:\n', 'v1.1:\n');
    let head = replaced(
      orderV11,
      'schemas/Order.yaml',
      '    note:\n',
      '    trackingNumber:\n      type: string\n      maxLength: 40\n    note:\n',
    );
    head = replaced(
      head,
      'schemas/Order.yaml',
      '    note: Import of contracts/orders.yaml (OpenAPI 3.1.0, mode shared), component Order; Customer inline (one user)\n',
      '    note: Import of contracts/orders.yaml (OpenAPI 3.1.0, mode shared), component Order; Customer inline (one user)\n  v1.1:\n    tag: SHOP-7\n    file: schemas/Order.yaml\n    add:\n      - path: /properties/trackingNumber\n        value:\n          type: string\n          maxLength: 40\n',
    );
    head = replaced(head, 'schemas/Order.yaml', './Money.yaml#/v1.0', './Amount.yaml#/v1.0');
    head = replaced(head, 'api/orders/createOrder.yaml', 'schemas/Money.yaml#/v1.0', 'schemas/Amount.yaml#/v1.0');
    const { 'schemas/Money.yaml': money, ...rest } = head;
    head = { ...rest, 'schemas/Amount.yaml': money ?? '' };
    for (const path of ['api/orders/listOrders.yaml', 'api/orders/getOrder.yaml', 'api/orders/createOrder.yaml'])
      head = replaced(
        replaced(head, path, 'Order.yaml#/v1.0', 'Order.yaml#/v1.1'),
        path,
        '  v1.0: BASELINE\n',
        '  v1.0: BASELINE\n  v1.1: SHOP-7\n',
      );
    head = replaced(head, 'securitySchemes/bearerAuth.yaml', 'type: http', 'description: Bearer token\ntype: http');
    head = replaced(head, 'openapi.yaml', 'title: Orders API', 'title: Orders');
    head = replaced(head, 'types/OrderId.yaml', '  type: string\n  format: uuid\n', '  format: uuid\n  type: string\n');
    const diff = await diffOf(base, head);
    expect(diff.unclassified).toEqual([]);
    const order = diff.models.find((item) => item.file === 'schemas/Order.yaml');
    expect(order).toMatchObject({ before: 'v1.0', after: 'v1.1', move: 'revision', recorded: [{ tag: 'SHOP-7' }] });
    expect(order?.cascade).toEqual([
      'api/orders/createOrder.yaml',
      'api/orders/getOrder.yaml',
      'api/orders/listOrders.yaml',
    ]);
    expect(order?.fields.map((field) => field.kind)).toContain('added');
    expect(diff.models.find((item) => item.file === 'schemas/Amount.yaml')).toMatchObject({
      status: 'renamed',
      from: 'schemas/Money.yaml',
      move: 'none',
    });
    expect(diff.renames).toMatchObject([{ kind: 'model', from: 'Money', to: 'Amount', breakingForClients: true }]);
    expect(diff.document?.changes.map((change) => change.keyword)).toEqual(['info', 'description']);
    expect(diff.verdict.noApiChangeFiles.formatting).toBe(1);
    const md = renderDiffMarkdown(diff);
    expect(md).toContain('#### Document');
    expect(md).toContain('- Renamed from `schemas/Money.yaml`');
    expect(md).toContain('- model `Money` → `Amount`');
    expect(md).toContain('- No API change in 1 reformatted file');
  });

  it('migrations-007: gives the referrers of a pure model-file move a revision, no breaking field and no approval', async () => {
    let head = replaced(base, 'schemas/Order.yaml', 'v1.0:\n', 'v1.1:\n');
    head = replaced(head, 'schemas/Order.yaml', './Money.yaml#/v1.0', './Amount.yaml#/v1.0');
    head = replaced(
      head,
      'schemas/Order.yaml',
      '    note: Import of contracts/orders.yaml (OpenAPI 3.1.0, mode shared), component Order; Customer inline (one user)\n',
      '    note: Import of contracts/orders.yaml (OpenAPI 3.1.0, mode shared), component Order; Customer inline (one user)\n  v1.1:\n    tag: SHOP-8\n    file: schemas/Order.yaml\n    update:\n      - path: /properties/total/$ref\n        value: ./Amount.yaml#/v1.0\n',
    );
    head = replaced(head, 'api/orders/createOrder.yaml', 'schemas/Money.yaml#/v1.0', 'schemas/Amount.yaml#/v1.0');
    const { 'schemas/Money.yaml': money, ...rest } = head;
    head = {
      ...rest,
      'schemas/Amount.yaml': money ?? '',
      'migrations/SHOP-8.yaml':
        "migration: SHOP-8\ntag: SHOP-8\ntitle: Move Money\nchanges:\n  - file: schemas/Money.yaml\n    rename:\n      - path: ''\n        to: schemas/Amount.yaml\n",
    };
    for (const path of ['api/orders/listOrders.yaml', 'api/orders/getOrder.yaml', 'api/orders/createOrder.yaml'])
      head = replaced(
        replaced(head, path, 'Order.yaml#/v1.0', 'Order.yaml#/v1.1'),
        path,
        '  v1.0: BASELINE\n',
        '  v1.0: BASELINE\n  v1.1: SHOP-8\n',
      );
    const diff = await diffOf(base, head);
    const order = diff.models.find((item) => item.file === 'schemas/Order.yaml');
    expect(order).toMatchObject({ before: 'v1.0', after: 'v1.1', move: 'revision', codeOwner: false, fields: [] });
    expect(order?.recorded).toEqual([
      { version: 'v1.1', tag: 'SHOP-8', changes: ['update /properties/total/$ref'], cascade: true },
    ]);
    expect(diff.verdict).toMatchObject({ approvalRequired: false, codeOwnerRequired: false, highestClass: 'none' });
    const md = renderDiffMarkdown(diff);
    expect(md).not.toContain('major');
    expect(md).not.toContain('Recorded by `SHOP-8`');
    expect(md).toContain('- Reference updates by `SHOP-8` (`v1.1`): `update /properties/total/$ref`');
  });

  it('collapses endpoints with the same change and reports examples, moves and markers', async () => {
    let head = replaced(
      base,
      'api/orders/listOrders.yaml',
      'x-aspec-endpoint: GET /orders',
      'x-aspec-endpoint: GET /orders/all',
    );
    for (const path of ['api/orders/getOrder.yaml', 'api/orders/createOrder.yaml'])
      head = replaced(head, path, 'summary: ', 'description: Shared note\nsummary: ');
    head = replaced(head, 'api/orders/listOrders.yaml', 'x-aspec-response: BadRequest', 'x-aspec-response: Invalid');
    head = {
      ...head,
      'api/orders/_examples/getOrder.yaml': '# x\nresponse-200:application~1json:\n  One:\n    value: 1\n',
      'examples/Sample.yaml': 'v1.0:\n  One:\n    value: 2\nmigrations:\n  v1.0:\n    tag: BASELINE\n',
    };
    const before = {
      ...base,
      'api/orders/_examples/getOrder.yaml': '# x\nresponse-200:application~1json:\n  One:\n    value: 0\n',
      'examples/Sample.yaml': 'v1.0:\n  One:\n    value: 1\nmigrations:\n  v1.0:\n    tag: BASELINE\n',
    };
    const diff = await diffOf(before, head);
    expect(diff.unclassified).toEqual([]);
    expect(diff.renames).toMatchObject([{ kind: 'endpoint-move', from: 'GET /orders', to: 'GET /orders/all' }]);
    expect(diff.policy.map((item) => item.type)).toEqual(['marker-changed']);
    expect(diff.models.find((item) => item.file === 'examples/Sample.yaml')?.move).toBe('revision');
    const md = renderDiffMarkdown(diff);
    expect(md).toContain('#### 2 endpoints: `GET /orders/{orderId}` (`getOrder`), `POST /orders` (`createOrder`)');
    expect(md).toContain('endpoint moved `GET /orders` → `GET /orders/all` (`api/orders/listOrders.yaml`)');
  });

  it('reports an initial import, a partial diff and a removed tree', async () => {
    const initial = diffSides({ base: emptySide({ rev: 'empty' }), head: (await sides({ base, head: base })).head });
    expect(initial.verdict).toMatchObject({ initialImport: true, text: 'Initial import: 3 endpoints added.' });
    expect(initial.unclassified).toEqual([]);
    expect(renderDiffMarkdown(initial)).toContain('`empty` (no tree)');

    const broken = replaced(base, 'api/orders/getOrder.yaml', 'Order.yaml#/v1.0', 'Missing.yaml#/v1.0');
    const partial = await diffOf(base, broken);
    expect(partial.status).toBe('partial');
    expect(partial.verdict.partial).toBe(true);
    expect(partial.endpoints).toMatchObject([{ status: 'files-only', operationId: 'getOrder' }]);
    expect(partial.unclassified).toEqual([]);
    const md = renderDiffMarkdown(partial);
    expect(md).toContain('(does not bundle)');
    expect(md).toContain('Changed files, not classified');

    const invalid = await diffOf(base, { ...base, 'aspec.yaml': `${base['aspec.yaml'] ?? ''}bogus: 1\n` });
    expect(invalid.head.state).toBe('unbundled');
    expect(invalid.policy).toMatchObject([{ pointer: '/bogus', area: 'other', approvalRequired: false }]);

    const removed = diffSides({ base: (await sides({ base, head: base })).base, head: emptySide({ rev: 'gone' }) });
    expect(removed.verdict.endpoints.removed).toBe(3);
    expect(removed.unclassified).toEqual([]);
  });

  it('names projection changes at the resolved schema and leaves readOnly fields out of requests', async () => {
    const reference = '        schema:\n          $ref: ../../schemas/Order.yaml#/v1.0\n';
    const inline =
      '        x-aspec-schema: NewOrder\n        type: object\n        required:\n          - total\n        properties:\n          total:\n            $ref: ../../schemas/Money.yaml#/v1.0\n          note:\n            type: string\n';
    let before = replaced(
      base,
      'api/orders/createOrder.yaml',
      inline,
      '        $ref: ../../schemas/Order.yaml#/v1.0\n',
    );
    before = replaced(before, 'api/orders/getOrder.yaml', reference, `${reference}          description: The order\n`);
    let after = replaced(
      before,
      'schemas/Order.yaml',
      '    note:\n',
      '    trackingNumber:\n      type: string\n    createdAt:\n      type: string\n      readOnly: true\n    note:\n',
    );
    after = replaced(
      after,
      'api/orders/getOrder.yaml',
      '          description: The order\n',
      '          description: The order as stored\n          properties:\n            trackingNumber: false\n',
    );
    const diff = await diffOf(before, after);
    const texts = (operationId: string): string[] =>
      diff.endpoints.find((item) => item.operationId === operationId)?.changes.map((change) => change.text) ?? [];
    expect(texts('getOrder')).toEqual([
      'response 200 → description: changed from The order to The order as stored (documentation)',
      'response 200 → createdAt: added (non-breaking)',
      'response 200 → trackingNumber: excluded (non-breaking)',
    ]);
    expect(texts('createOrder')).toEqual([
      'request → trackingNumber: added (non-breaking)',
      'response 201 → createdAt: added (non-breaking)',
      'response 201 → trackingNumber: added (non-breaking)',
    ]);
    const md = renderDiffMarkdown(diff);
    expect(md).not.toContain('allOf');
    expect(md).not.toContain('$ref');
  });

  it('names a new endpoint version by the endpoint it supersedes, and keeps revisions apart (AD §9.6)', async () => {
    const created = base['api/orders/createOrder.yaml'] ?? '';
    const versioned = created
      .replace('x-aspec-endpoint: POST /orders', 'x-aspec-endpoint: POST /v2/orders')
      .replace('  v1.0: BASELINE\n', '  v1.0: SHOP-9\nx-aspec-supersedes: createOrder\n');
    let head = replaced(
      base,
      'api/orders/createOrder.yaml',
      '  v1.0: BASELINE\n',
      '  v1.0: BASELINE\n  v1.1: SHOP-9\nx-aspec-superseded-by: createOrderV2\ndeprecated: true\n',
    );
    head = replaced(head, 'api/orders/getOrder.yaml', '  v1.0: BASELINE\n', '  v1.0: BASELINE\n  v1.1: SHOP-9\n');
    head = { ...head, 'api/orders/createOrderV2.yaml': versioned };
    const diff = await diffOf(base, head);
    const item = (operationId: string) => diff.endpoints.find((endpoint) => endpoint.operationId === operationId);
    expect(item('createOrderV2')).toMatchObject({ status: 'added', supersedes: 'createOrder' });
    // the same contract apart from the deprecation of v1: nothing to compare
    expect(item('createOrderV2')?.againstSuperseded).toBeUndefined();
    expect(item('createOrder')).toMatchObject({ status: 'deprecated', supersededBy: 'createOrderV2' });
    expect(item('getOrder')).toMatchObject({ status: 'tree-only', versions: [{ version: 'v1.1', tag: 'SHOP-9' }] });
    expect(item('getOrder')?.supersedes).toBeUndefined();
    const again = await diffOf(head, head);
    expect(again.endpoints).toEqual([]);
    const entry = entryOf({ tag: 'SHOP-9', diff, single: true });
    expect(entry.newVersions).toEqual([
      { route: 'POST /v2/orders', operationId: 'createOrderV2', supersedes: 'createOrder' },
    ]);
    expect(entry.added).toEqual([]);
    expect(entry.deprecated).toEqual(['POST /orders']);
    expect(entry.revisions.map((line) => `${line.operationId ?? ''} ${line.version}`)).toEqual([
      'getOrder v1.1',
      'createOrder v1.1',
      'createOrderV2 v1.0',
    ]);
    const md = renderChangelogMarkdown({
      schema: 'aspec-changelog/1',
      by: 'ticket',
      to: 'HEAD',
      entries: [entry],
      endpoints: [],
      models: [],
    });
    expect(md).toContain('- New endpoint versions: `POST /v2/orders` (`createOrderV2`) supersedes `createOrder`');
    expect(md).toContain('- Endpoint revisions without an API change: `getOrder v1.1`');
    expect(md).not.toContain('- Added:');
  });

  it('says how a new endpoint version differs from the endpoint it supersedes', async () => {
    const created = base['api/orders/createOrder.yaml'] ?? '';
    const v2 = (route: string, supersedes: string): string =>
      created
        .replace('x-aspec-endpoint: POST /orders', `x-aspec-endpoint: POST ${route}`)
        .replace('  v1.0: BASELINE\n', `  v1.0: SHOP-9\nx-aspec-supersedes: ${supersedes}\n`)
        .replace('        required:\n          - total\n', '        required:\n          - total\n          - note\n');
    let head = replaced(
      base,
      'api/orders/createOrder.yaml',
      '  v1.0: BASELINE\n',
      '  v1.0: BASELINE\n  v1.1: SHOP-9\nx-aspec-superseded-by: createOrderV2\ndeprecated: true\n',
    );
    head = {
      ...head,
      'api/orders/createOrderV2.yaml': v2('/v2/orders', 'createOrder'),
      'api/orders/createOrderV3.yaml': v2('/v3/orders', 'placeOrder'),
    };
    const diff = await diffOf(base, head);
    const item = (operationId: string) => diff.endpoints.find((endpoint) => endpoint.operationId === operationId);
    expect(item('createOrderV2')?.againstSuperseded?.map((change) => change.text)).toEqual([
      'request: required note added (breaking)',
    ]);
    // a supersede link to an endpoint the head does not have: nothing to compare with
    expect(item('createOrderV3')).toMatchObject({ status: 'added', supersedes: 'placeOrder' });
    expect(item('createOrderV3')?.againstSuperseded).toBeUndefined();
    const md = renderDiffMarkdown(diff);
    expect(md).toContain(
      '- New version of `createOrder`\n- Against `createOrder`: request: required `note` added (**breaking**)\n',
    );
    const entry = entryOf({ tag: 'SHOP-9', diff, single: true });
    const log = renderChangelogMarkdown({
      schema: 'aspec-changelog/1',
      by: 'ticket',
      to: 'HEAD',
      entries: [entry],
      endpoints: [],
      models: [],
    });
    expect(log).toContain(
      'new version of `createOrder`\n  - Against `createOrder`: request: required `note` added (**breaking**)\n',
    );
  });

  it('reports no API change for formatting and tree-only changes', async () => {
    const head = replaced(
      base,
      'types/OrderId.yaml',
      '  type: string\n  format: uuid\n',
      '  format: uuid\n  type: string\n',
    );
    const diff = await diffOf(base, head);
    expect(diff.verdict).toMatchObject({ noApiChange: true, highestClass: 'none', approvalRequired: false });
    expect(diff.verdict.text).toBe('No API change: 1 reformatted file.');
    const md = renderDiffMarkdown(diff);
    expect(md).toContain('- Approval required: no');
    expect(md).toContain('### 4. Models\n\n| Model');
  });
});

describe('diff of unusual trees', () => {
  const base = ordersFiles('shared');

  it('lists what no section explains, and survives broken files', async () => {
    const head: FileMap = {
      ...base,
      'api/odd/bad.yaml': 'x-aspec-endpoint: FETCH /x\nsummary: bad\n',
      'api/orders/_examples/nobody.yaml': 'response-200:application~1json:\n  One:\n    value: 1\n',
      'api/orders/broken.yaml': 'a: [\n',
      'migrations/X-1.yaml': 'migration: [\n',
      'migrations/sub/X-2.yaml': 'migration: X-2\ntag: X-2\ntitle: Nested\nchanges: []\n',
    };
    const diff = await diffOf(base, head);
    expect(diff.status).toBe('partial');
    expect(diff.unclassified).toEqual([
      { id: 'file:api/orders/broken.yaml', kind: 'file', file: 'api/orders/broken.yaml' },
    ]);
    expect(diff.migrations.items.map((item) => item.tag)).toEqual(['X-1', 'migrations/sub/X-2.yaml']);
    expect(diff.endpoints.map((item) => item.route)).toEqual([
      'file:api/odd/bad.yaml',
      'file:api/orders/_examples/nobody.yaml',
    ]);
    expect(renderDiffMarkdown(diff)).toContain('### 9. Unclassified\n\n**Warning**: 1 changes no section explains.');
  });

  it('reads a manifest that does not parse as an empty one', async () => {
    const diff = await diffOf(base, { ...base, 'aspec.yaml': 'a: [\n' });
    expect(diff.head.state).toBe('unbundled');
    expect(diff.policy.map((item) => item.after)).toEqual([undefined, undefined, undefined, undefined]);
    expect(diff.unclassified).toEqual([]);
  });

  it('keeps a version move of a reference it cannot resolve as endpoint content', async () => {
    const remote = replaced(
      base,
      'api/orders/getOrder.yaml',
      '$ref: ../../types/OrderId.yaml#/v1.0',
      '$ref: https://x.example/OrderId.yaml#/v1.0',
    );
    const moved = replaced(remote, 'api/orders/getOrder.yaml', 'OrderId.yaml#/v1.0', 'OrderId.yaml#/v1.1');
    const diff = await diffOf(remote, moved);
    expect(diff.models).toEqual([]);
    expect(diff.unclassified).toEqual([]);
  });

  it('classifies documentation-only changes and decisions about models', async () => {
    const head = replaced(base, 'api/orders/getOrder.yaml', 'summary: Get an order', 'summary: Fetch an order');
    const resolutions = [
      'resolutions:',
      '  - id: k1',
      '    kind: K1',
      '    file: schemas/Money.yaml',
      '    path: /properties/amount',
      '    take: migration',
      '  - id: k2',
      '    kind: K2',
      '    file: types/Nothing.yaml',
      '    path: /x',
      '    take: target',
    ].join('\n');
    const withDecision = {
      ...replaced(head, 'schemas/Money.yaml', '      minimum: 0\n', '      minimum: 0\n      description: Amount\n'),
      'migrations.yaml': 'migrations:\n  - $ref: ./migrations/D-1.yaml\n',
      'migrations/D-1.yaml': `migration: D-1\ntag: D-1\ntitle: Decide\nchanges: []\n${resolutions}\n`,
    };
    const diff = await diffOf(base, withDecision);
    expect(diff.verdict.highestClass).toBe('documentation');
    expect(diff.decisions.map((item) => item.class)).toEqual(['non-breaking', 'none']);
    expect(diff.unclassified).toEqual([]);
  });
});
