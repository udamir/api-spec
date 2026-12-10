import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { gitSandbox } from '../../support/gitSandbox.ts';
import { migrationText, ordersRepo, readText } from '../../support/migrate.ts';
import { reviewHistory, type ReviewHistory } from '../../support/review.ts';
import { runCli } from '../../support/runCli.ts';
import { createFinding, createRuleRegistry } from '../../../src/report/index.ts';
import { RV_RULES } from '../../../src/revision/index.ts';
import type { Json } from '../../../src/util/index.ts';
import type { ExpectedTreeProvider, RecordedChangeCheck } from '../../../src/review/index.ts';
import { changelogModule } from '../../../src/cli/commands/changelog.ts';
import { diffModule } from '../../../src/cli/commands/diff.ts';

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

  it('names the model of a change inside a reference cycle, not the internal cycle index', async () => {
    const repo = await gitSandbox();
    const pet = { $ref: '#/components/schemas/Pet' };
    const body = { content: { 'application/json': { schema: pet } } };
    const part = (name: string): Json => ({
      allOf: [pet, { type: 'object', properties: { [name]: { type: 'string' } } }],
    });
    const source = {
      openapi: '3.1.0',
      info: { title: 'Pets', version: '1' },
      paths: {
        '/pets': {
          post: {
            operationId: 'createPet',
            requestBody: body,
            responses: { '201': { description: 'Created', ...body } },
          },
        },
      },
      components: {
        schemas: {
          Pet: {
            type: 'object',
            required: ['petType'],
            properties: { petType: { type: 'string' } },
            discriminator: {
              propertyName: 'petType',
              mapping: { cat: '#/components/schemas/Cat', dog: '#/components/schemas/Dog' },
            },
          },
          Cat: part('meow'),
          Dog: part('bark'),
        },
      },
    };
    await writeFile(join(repo.dir, 'pets.yaml'), JSON.stringify(source));
    const init = await runCli(['init', 'pets.yaml', '--mode', 'shared', '--as-of', '2026-01-01'], repo.dir);
    expect(init.exitCode, init.stdout).toBe(0);
    await repo.commit('init');
    const dog = await readText(repo.dir, 'schemas/Dog.yaml');
    await writeFile(
      join(repo.dir, 'schemas/Dog.yaml'),
      dog.replace('type: object\n', 'type: object\n      required:\n        - bark\n'),
    );
    const md = await runCli(['diff', '--base', 'HEAD', '--report', 'md'], repo.dir);
    expect(md.stdout).not.toContain('$cycle');
    expect(md.stdout).toContain('model `Dog`');
  });

  it('refuses bad option combinations with IN-006', async () => {
    const none = await runCli(['diff'], history.repo.dir);
    expect(none.exitCode).toBe(2);
    expect(none.report?.findings[0]?.message.template).toBe('invalid-option');
    const both = await runCli(['diff', '--migration', 'SHOP-1', '--head', 'HEAD'], history.repo.dir);
    expect(both.report?.findings[0]?.message.template).toBe('conflicting-options');
    const unwired = await runCli(['diff', '--migration', 'SHOP-1'], history.repo.dir, { commands: [diffModule()] });
    expect(unwired.exitCode).toBe(2);
    expect(unwired.report?.findings[0]?.message.template).toBe('not-available');
    const unverified = await runCli(['diff', '--base', history.init], history.repo.dir, { commands: [diffModule()] });
    expect(unverified.stdout).toContain('- Recorded-change verification (RV-016): not computed.');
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
    const refused = await runCli(['changelog', '--migration', 'SHOP-8'], history.repo.dir, {
      commands: [changelogModule()],
    });
    expect(refused.exitCode).toBe(2);
    const run = await runCli(['changelog', '--migration', 'SHOP-8'], history.repo.dir, {
      commands: [changelogModule({ expectedTree })],
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toContain('(not merged)');
  });
});

describe('diff and changelog wired to the apply engine', () => {
  const ORDER = 'schemas/Order.yaml';

  it('diffs an open migration against its expected tree and verifies recorded changes over a range', async () => {
    const repo = await ordersRepo();
    const changes = [{ file: ORDER, add: [{ path: '/description', value: 'An order' }] }];
    await writeFile(join(repo.dir, 'migrations/LB-3101.yaml'), migrationText('LB-3101', repo.base, changes));
    const migration = await runCli(['diff', '--migration', 'LB-3101', '--report', 'md'], repo.dir);
    expect(migration.exitCode).toBe(0);
    expect(migration.stdout).toContain('`expected tree`');
    expect(migration.stdout).toContain('`schemas/Order.yaml` | `v1.0` → `v1.1`');
    const changelog = await runCli(['changelog', '--migration', 'LB-3101'], repo.dir);
    expect(changelog.exitCode).toBe(0);
    expect(changelog.stdout).toContain('(not merged)');
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const passed = await runCli(['diff', '--base', 'main'], repo.dir);
    expect(passed.stdout).toContain('- Recorded-change verification (RV-016): passed.');
    await writeFile(join(repo.dir, ORDER), (await readText(repo.dir, ORDER)).replace('An order', 'Edited'));
    const edited = await runCli(['diff', '--base', 'main', '--report', 'json'], repo.dir);
    expect(edited.exitCode).toBe(0);
    expect(edited.report?.findings.map((item) => [item.rule, item.location.pointer])).toEqual([
      ['RV-016', '/v1.1/description'],
    ]);
  });
});
