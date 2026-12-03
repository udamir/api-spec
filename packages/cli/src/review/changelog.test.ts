import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { normalized, reviewHistory, type ReviewHistory } from '../../test/support/review.ts';
import { gitSandbox } from '../../test/support/gitSandbox.ts';
import { memoryStore, ordersFiles } from '../../test/support/tree.ts';
import {
  buildChangelog,
  inventoryAt,
  inventoryCommits,
  renderChangelogMarkdown,
  type ExpectedTreeProvider,
} from './index.ts';

const same: ExpectedTreeProvider = ({ base }) => Promise.resolve(base);
const empty: ExpectedTreeProvider = () => Promise.resolve(memoryStore({}));

function inventory(tags: readonly string[]): string {
  return `migrations:\n${tags.map((tag) => `  - $ref: ./migrations/${tag}.yaml\n`).join('')}`;
}

function version(text: string | undefined, tag: string): string {
  return (text ?? '').replace('  v1.0: BASELINE\n', `  v1.0: BASELINE\n  v1.1: ${tag}\n`);
}

const readOrdersMigration = (title: string): string =>
  `migration: M-1\ntag: M-1\ntitle: ${title}\nchanges:\n  - file: api/orders/getOrder.yaml\n    update:\n      - path: /summary\n        value: Read an order\n`;

describe('changelog', () => {
  let history: ReviewHistory;

  beforeAll(async () => {
    history = await reviewHistory();
  });

  it('renders per ticket in merge order (golden Markdown and JSON)', async () => {
    const changelog = await buildChangelog({ cwd: history.repo.dir, by: 'ticket' });
    expect(changelog.entries.map((entry) => entry.tag)).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3']);
    expect(changelog.entries[1]?.commit).toBe(history.shop2);
    expect(changelog.entries[2]?.endpoints[0]?.class).toBe('breaking');
    expect(changelog.entries[2]?.resolutions).toMatchObject([{ conflict: 'c0ffee000001' }]);
    await expect(normalized(renderChangelogMarkdown(changelog), history)).toMatchFileSnapshot(
      './__golden__/changelog.md',
    );
    await expect(normalized(`${JSON.stringify(changelog, null, 2)}\n`, history)).toMatchFileSnapshot(
      './__golden__/changelog.json',
    );
  });

  it('renders per endpoint and per model (golden)', async () => {
    const endpoints = await buildChangelog({ cwd: history.repo.dir, by: 'endpoint' });
    expect(endpoints.entries).toEqual([]);
    await expect(normalized(renderChangelogMarkdown(endpoints), history)).toMatchFileSnapshot(
      './__golden__/changelog-endpoint.md',
    );
    const models = await buildChangelog({ cwd: history.repo.dir, by: 'model' });
    await expect(normalized(renderChangelogMarkdown(models), history)).toMatchFileSnapshot(
      './__golden__/changelog-model.md',
    );
  });

  it('limits the range with --from and --to (migration tags, releases or commits)', async () => {
    const tags = async (options: { from?: string; to?: string }): Promise<string[]> =>
      (await buildChangelog({ cwd: history.repo.dir, by: 'ticket', ...options })).entries.map((entry) => entry.tag);
    expect(await tags({ from: 'SHOP-1' })).toEqual(['SHOP-2', 'SHOP-3']);
    expect(await tags({ to: 'SHOP-2' })).toEqual(['SHOP-1', 'SHOP-2']);
    expect(await tags({ from: history.shop1 })).toEqual(['SHOP-2', 'SHOP-3']);
    expect(await tags({ from: history.init, to: history.shop2 })).toEqual(['SHOP-1', 'SHOP-2']);
    const ranged = await buildChangelog({ cwd: history.repo.dir, by: 'endpoint', from: 'SHOP-2' });
    expect(ranged.from).toBe('SHOP-2');
    expect(ranged.endpoints.flatMap((item) => item.versions.map((line) => line.tag))).toEqual(['SHOP-3', 'SHOP-3']);
    const models = await buildChangelog({ cwd: history.repo.dir, by: 'model', from: 'SHOP-1' });
    expect(models.models).toEqual([]);
    expect(renderChangelogMarkdown(models)).toContain('Nothing in the range.');
  });

  it('renders one merged migration with --migration', async () => {
    const one = await buildChangelog({ cwd: history.repo.dir, by: 'ticket', migration: 'SHOP-1' });
    expect(one.entries).toMatchObject([
      {
        tag: 'SHOP-1',
        models: [{ file: 'types/OrderStatus.yaml', move: 'major' }],
        revisions: [{}, {}, {}],
        newVersions: [],
      },
    ]);
  });

  it('renders an unmerged migration through the expected tree, or refuses without it', async () => {
    await history.repo.write({
      'migrations/SHOP-9.yaml':
        'migration: SHOP-9\ntag: SHOP-9\ntitle: Nothing yet\nchanges:\n  - file: types/OrderId.yaml\n    update:\n      - path: /format\n        value: uuid\n',
    });
    await expect(buildChangelog({ cwd: history.repo.dir, by: 'ticket', migration: 'SHOP-9' })).rejects.toMatchObject({
      seed: { rule: 'IN-006', template: 'not-available' },
    });
    const entry = await buildChangelog({
      cwd: history.repo.dir,
      by: 'ticket',
      migration: 'SHOP-9',
      expectedTree: same,
    });
    expect(entry.entries).toMatchObject([{ tag: 'SHOP-9', title: 'Nothing yet', endpoints: [] }]);
    expect(entry.entries[0]?.commit).toBeUndefined();
    const md = renderChangelogMarkdown(entry);
    expect(md).toContain('### `SHOP-9`: `Nothing yet` (not merged)');
    expect(md).toContain('- No API change.');
    await expect(
      buildChangelog({ cwd: history.repo.dir, by: 'ticket', migration: 'SHOP-404', expectedTree: same }),
    ).rejects.toMatchObject({ seed: { rule: 'RT-002', template: 'file-missing' } });
    const gone = await buildChangelog({
      cwd: history.repo.dir,
      by: 'ticket',
      migration: 'SHOP-9',
      expectedTree: empty,
    });
    expect(gone.entries[0]?.removed).toHaveLength(3);
  });
});

describe('changelog of a history that starts with migrations', () => {
  it('diffs a root commit against no tree and attributes a commit with two migrations by version lines', async () => {
    const repo = await gitSandbox();
    const tree = ordersFiles('shared');
    await repo.write({
      ...tree,
      'migrations.yaml': inventory(['R-1']),
      'migrations/R-1.yaml': 'migration: R-1\ntag: R-1\ntitle: Root\nchanges: []\n',
    });
    await repo.commit('root');
    await repo.write({
      'api/orders/getOrder.yaml': version(tree['api/orders/getOrder.yaml'], 'R-2').replace(
        'summary: Get',
        'summary: Read',
      ),
      'api/orders/listOrders.yaml': version(tree['api/orders/listOrders.yaml'], 'R-3').replace(
        'summary: List',
        'summary: Page',
      ),
      'migrations.yaml': inventory(['R-1', 'R-2', 'R-3']),
      'migrations/R-2.yaml':
        'migration: R-2\ntag: R-2\ntitle: Two\nchanges:\n  - file: api/orders/getOrder.yaml\n    update:\n      - path: /summary\n        value: Read an order\n',
    });
    await repo.commit('two at once');
    await repo.write({
      'api/odd/bad.yaml': 'x-aspec-endpoint: FETCH /x\n',
      'types/Loose.yaml': 'type: string\n',
      'migrations.yaml': inventory(['R-1', 'R-2', 'R-3', 'R-4']),
    });
    await repo.commit('broken');
    const changelog = await buildChangelog({ cwd: repo.dir, by: 'ticket' });
    expect(changelog.entries.map((entry) => [entry.tag, entry.endpoints.map((item) => item.operationId)])).toEqual([
      ['R-1', ['listOrders', 'getOrder', 'createOrder']],
      ['R-2', ['getOrder']],
      ['R-3', ['listOrders']],
      ['R-4', []],
    ]);
    expect(changelog.entries[2]?.title).toBeUndefined();
    expect(changelog.entries[3]?.partial).toBe(true);
    const endpoints = await buildChangelog({ cwd: repo.dir, by: 'endpoint' });
    expect(endpoints.endpoints.map((item) => item.route)).not.toContain('api/odd/bad.yaml');
    const models = await buildChangelog({ cwd: repo.dir, by: 'model' });
    expect(models.models.map((item) => item.file)).not.toContain('types/Loose.yaml');
  });
});

describe('changelog of a migration made in several commits (migrations-006)', () => {
  it('attributes every commit up to the next listing to the migration, not only the commit that listed it', async () => {
    const repo = await gitSandbox();
    const tree = ordersFiles('shared');
    await repo.write({ ...tree, 'migrations.yaml': inventory([]) });
    await repo.commit('init');
    await repo.write({ 'migrations/M-1.yaml': readOrdersMigration('Started') });
    await repo.commit('migration new');
    await repo.write({ 'migrations.yaml': inventory(['M-1']) });
    const listing = await repo.commit('first apply: nothing yet');
    await repo.write({
      'migrations/M-1.yaml': readOrdersMigration('Read orders'),
      'api/orders/getOrder.yaml': version(tree['api/orders/getOrder.yaml'], 'M-1').replace(
        'summary: Get',
        'summary: Read',
      ),
    });
    await repo.commit('the change');
    await repo.write({
      'migrations.yaml': inventory(['M-1', 'M-2']),
      'migrations/M-2.yaml': 'migration: M-2\ntag: M-2\ntitle: Next\nchanges: []\n',
    });
    await repo.commit('next migration listed');
    await repo.write({
      'api/orders/listOrders.yaml': version(tree['api/orders/listOrders.yaml'], 'M-2').replace(
        'summary: List',
        'summary: Page',
      ),
    });
    await repo.commit('the next change');
    const changelog = await buildChangelog({ cwd: repo.dir, by: 'ticket' });
    expect(
      changelog.entries.map((entry) => [entry.tag, entry.commit, entry.endpoints.map((item) => item.operationId)]),
    ).toEqual([
      ['M-1', listing, ['getOrder']],
      ['M-2', expect.any(String), ['listOrders']],
    ]);
    expect(changelog.entries[0]?.title).toBe('Read orders');
    expect(renderChangelogMarkdown(changelog)).not.toContain('No API change');
  });
});

describe('inventory history', () => {
  it('finds the commit that appended each line, through removals and root commits', async () => {
    const repo = await gitSandbox();
    await repo.write({ 'migrations.yaml': inventory(['A-1']) });
    const root = await repo.commit('root');
    await repo.remove(['migrations.yaml']);
    const removed = await repo.commit('removed');
    await repo.write({ 'migrations.yaml': inventory(['A-1', 'A-2']) });
    const back = await repo.commit('back');
    const commits = await inventoryCommits(repo, 'HEAD');
    expect(commits.get('A-1')).toEqual({ commit: root, tags: ['A-1'], end: removed });
    expect(commits.get('A-2')?.commit).toBe(back);
    expect(await inventoryAt(repo, 'HEAD~1')).toEqual([]);
    const treeless = await buildChangelog({ cwd: repo.dir, by: 'endpoint' });
    expect(treeless.endpoints).toEqual([]);
  });
});
