import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { reviewHistory, type ReviewHistory } from '../../../test/support/review.ts';
import { runCli } from '../../../test/support/runCli.ts';
import { createFinding, createRuleRegistry } from '../../report/index.ts';
import { RV_RULES } from '../../revision/index.ts';
import type { ExpectedTreeProvider, RecordedChangeCheck } from '../../review/index.ts';
import { changelogModule } from './changelog.ts';
import { diffModule } from './diff.ts';

const expectedTree: ExpectedTreeProvider = ({ base }) => Promise.resolve(base);

describe('aspec diff', () => {
  let history: ReviewHistory;

  beforeAll(async () => {
    history = await reviewHistory();
  });

  it('renders the diff of a revision against the working tree, and exits 0', async () => {
    const run = await runCli(['diff', '--base', history.init], history.repo.dir);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('## API diff');
    expect(run.stdout).toContain('`working tree`');
    expect(run.report?.data).toMatchObject({ schema: 'aspec-diff/1', status: 'complete' });
    const md = await runCli(
      ['diff', '--base', history.shop1, '--head', history.shop2, '--report', 'md'],
      history.repo.dir,
    );
    expect(md.stdout).toContain('### 6. Endpoints');
    const json = await runCli(['diff', '--base', 'HEAD~1', '--head', 'HEAD', '--report', 'json'], history.repo.dir);
    expect(JSON.parse(json.stdout)).toMatchObject({ command: 'diff', exit: { code: 0 }, data: { verdict: {} } });
  });

  it('refuses bad option combinations with IN-006', async () => {
    const none = await runCli(['diff'], history.repo.dir);
    expect(none.exitCode).toBe(2);
    expect(none.report?.findings[0]?.message.template).toBe('invalid-option');
    const both = await runCli(['diff', '--migration', 'SHOP-1', '--head', 'HEAD'], history.repo.dir);
    expect(both.report?.findings[0]?.message.template).toBe('conflicting-options');
    const unwired = await runCli(['diff', '--migration', 'SHOP-1'], history.repo.dir);
    expect(unwired.exitCode).toBe(2);
    expect(unwired.report?.findings[0]?.message.template).toBe('not-available');
    const option = await runCli(['diff', '--base', '-x'], history.repo.dir);
    expect(option.exitCode).toBe(2);
  });

  it('runs the recorded-change hook and lists its findings first', async () => {
    const finding = createFinding(createRuleRegistry(RV_RULES).require('RV-016'), {
      template: 'changed',
      file: 'openapi.yaml',
    });
    const seen: string[][] = [];
    const recordedChanges: RecordedChangeCheck = (input) => {
      seen.push([input.base, input.head ?? 'working tree', ...input.migrations]);
      return Promise.resolve([finding]);
    };
    const run = await runCli(['diff', '--base', history.shop1], history.repo.dir, {
      commands: [diffModule({ recordedChanges })],
    });
    expect(run.exitCode).toBe(0);
    expect(seen).toEqual([[history.shop1, 'working tree', 'SHOP-2', 'SHOP-3']]);
    expect(run.stdout).toContain('- **error** RV-016: `openapi.yaml` not covered by a migration.');
    expect(run.report?.findings).toHaveLength(1);
  });

  it('diffs one migration against its expected tree when the hook is wired', async () => {
    const commands = [diffModule({ expectedTree })];
    const run = await runCli(['diff', '--migration', 'SHOP-3'], history.repo.dir, { commands });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('`expected tree`');
    const missing = await runCli(['diff', '--migration', 'SHOP-404'], history.repo.dir, { commands });
    expect(missing.exitCode).toBe(3);
    await history.repo.write({ 'migrations/BAD-1.yaml': 'migration: [\n' });
    const bad = await runCli(['diff', '--migration', 'BAD-1'], history.repo.dir, { commands });
    expect(bad.exitCode).toBe(1);
    expect(bad.report?.findings[0]?.rule).toBe('IN-001');
    await history.repo.remove(['migrations/BAD-1.yaml']);
  });
});

describe('aspec changelog', () => {
  let history: ReviewHistory;

  beforeAll(async () => {
    history = await reviewHistory();
  });

  it('renders the changelog per ticket, endpoint and model, and exits 0', async () => {
    const run = await runCli(['changelog'], history.repo.dir);
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('### `SHOP-1`: `Add the archived order status`');
    const endpoints = await runCli(['changelog', '--by', 'endpoint', '--report', 'md'], history.repo.dir);
    expect(endpoints.stdout).toContain('## Changelog by endpoint');
    const json = await runCli(
      ['changelog', '--by', 'model', '--from', 'SHOP-1', '--to', 'SHOP-3', '--report', 'json'],
      history.repo.dir,
    );
    expect(JSON.parse(json.stdout)).toMatchObject({ command: 'changelog', data: { by: 'model', from: 'SHOP-1' } });
  });

  it('needs the expected tree for an unmerged migration', async () => {
    await history.repo.write({
      'migrations/SHOP-8.yaml': 'migration: SHOP-8\ntag: SHOP-8\ntitle: Later\nchanges: []\n',
    });
    const refused = await runCli(['changelog', '--migration', 'SHOP-8'], history.repo.dir);
    expect(refused.exitCode).toBe(2);
    const run = await runCli(['changelog', '--migration', 'SHOP-8'], history.repo.dir, {
      commands: [changelogModule({ expectedTree })],
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('(not merged)');
  });
});
