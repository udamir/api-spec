import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { CATALOG, model } from '../../support/bundleFixture.ts';
import { migrationText, ordersRepo, readText } from '../../support/migrate.ts';
import { runCli } from '../../support/runCli.ts';
import { tempDir } from '../../support/tempDir.ts';
import { ordersFiles, type FileMap } from '../../support/tree.ts';
import { writeTree } from '../../support/txnFixture.ts';
import { createFinding, CORE_REGISTRY, type CoverageEntry, type Finding } from '../../../src/report/index.ts';
import { isJsonObject, sha256 } from '../../../src/util/index.ts';
import { parseYaml } from '../../../src/yaml/index.ts';
import { bundleModule, register } from '../../../src/cli/commands/bundle.ts';
import { CHECK_STAGES, checkLoadedTree, type TreeCheck } from '../../../src/cli/commands/check.ts';

/** `bundle` whose check leaves out the lint engine: the catalog fixture has no servers, security or summaries. */
const NO_ENGINE = bundleModule((env, loaded) =>
  checkLoadedTree(
    env,
    loaded,
    CHECK_STAGES.filter((stage) => stage.id !== 'engine'),
  ),
);

async function repository(files: FileMap): Promise<string> {
  const dir = await tempDir();
  await writeTree(dir.path, files);
  return dir.path;
}

/** A check stage that hands back fixed findings and coverage. */
function hook(findings: Finding[], coverage: CoverageEntry[]): () => Promise<TreeCheck> {
  return () => Promise.resolve({ findings, coverage });
}

function parsedJson(text: string): unknown {
  return JSON.parse(text);
}

describe('aspec bundle', () => {
  it('writes the output set into dist with bundle.json listing every output', async () => {
    const cwd = await repository(ordersFiles('shared'));
    const run = await runCli(['bundle', '--sourcemap'], cwd);
    expect(run.exitCode).toBe(0);
    const files = (await readdir(join(cwd, 'dist'))).sort();
    expect(files).toEqual([
      'bundle.json',
      'orders.generator.map.json',
      'orders.generator.yaml',
      'orders.map.json',
      'orders.yaml',
    ]);
    const manifest = parsedJson(await readFile(join(cwd, 'dist', 'bundle.json'), 'utf8'));
    const render = await readFile(join(cwd, 'dist', 'orders.yaml'), 'utf8');
    expect(manifest).toMatchObject({
      name: 'orders',
      infoVersion: '1.0.0',
      outputs: [
        { kind: 'render', file: 'orders.yaml', sha256: sha256(render) },
        { kind: 'generator', file: 'orders.generator.yaml' },
      ],
      package: {},
    });
    const stages = run.report?.coverage ?? [];
    expect(stages.every((entry) => entry.stage.startsWith('check/') && entry.state !== 'failed')).toBe(true);
    expect(stages.find((entry) => entry.stage === 'check/composition')?.state).toBe('completed');
    expect(stages.find((entry) => entry.stage === 'check/engine')?.state).toBe('completed');
    expect(run.report?.data).toEqual({
      checked: true,
      written: ['orders.yaml', 'orders.map.json', 'orders.generator.yaml', 'orders.generator.map.json', 'bundle.json'],
      outputs: [
        { kind: 'render', file: 'orders.yaml' },
        { kind: 'generator', file: 'orders.generator.yaml' },
      ],
    });
    expect(parseYaml(render).ok).toBe(true);
  });

  it('writes one output with --out and verifies it', async () => {
    const cwd = await repository(CATALOG);
    const run = await runCli(
      ['bundle', '--out', 'out/api.json', '--format', 'json', '--output', 'generator', '--sourcemap', '--verify'],
      cwd,
      { commands: [NO_ENGINE] },
    );
    expect(run.exitCode).toBe(0);
    expect((await readdir(join(cwd, 'out'))).sort()).toEqual(['api.json', 'api.map.json']);
    const document = parsedJson(await readFile(join(cwd, 'out', 'api.json'), 'utf8'));
    expect(isJsonObject(document) && Object.keys(document).includes('components')).toBe(true);
    const plain = await runCli(['bundle', '--out', 'one.yaml', '--allof', 'keep', '--skip-check'], cwd);
    expect(plain.exitCode).toBe(0);
    expect((await readFile(join(cwd, 'one.yaml'), 'utf8')).includes('x-aspec-unchecked: true')).toBe(true);
    expect(plain.report?.coverage).toEqual([
      { stage: 'check', state: 'blocked', mandatory: false, reason: 'skip-check' },
    ]);
  });

  it('writes the multi-file entry document', async () => {
    const cwd = await repository(CATALOG);
    const run = await runCli(['bundle', '--refs', 'keep-files', '--out', '.aspec/entry.yaml'], cwd);
    expect(run.exitCode).toBe(0);
    const entry = parseYaml(await readFile(join(cwd, '.aspec', 'entry.yaml'), 'utf8'));
    expect(entry.value).toMatchObject({ paths: { '/items': { get: { $ref: '../api/items/listItems.yaml' } } } });
    const json = await runCli(['bundle', '--refs', 'keep-files', '--format', 'json'], cwd);
    expect(json.report?.data).toEqual({ entry: 'dist/catalog.entry.json' });
    expect(parsedJson(await readFile(join(cwd, 'dist', 'catalog.entry.json'), 'utf8'))).toMatchObject({
      openapi: '3.1.0',
    });
  });

  it('writes nothing when an error stops the bundle', async () => {
    const files = {
      ...CATALOG,
      'schemas/Item/summary.yaml': model('  $ref: ./Item.yaml#/v1.0\n  properties:\n    name:\n      type: integer\n'),
    };
    const cwd = await repository(files);
    const run = await runCli(['bundle'], cwd);
    expect(run.exitCode).toBe(1);
    const rules = run.report?.findings.map((finding) => finding.rule) ?? [];
    expect(rules.filter((rule) => rule === 'BD-001')).toHaveLength(1);
    expect(rules).toEqual(expect.arrayContaining(['ME-004', 'OA-007']));
    expect(await readdir(cwd)).not.toContain('dist');
  });

  it('refuses conflicting options, bad choices and a missing manifest', async () => {
    const cwd = await repository(CATALOG);
    const both = await runCli(['bundle', '--out', 'a.yaml', '--out-dir', 'x'], cwd);
    expect([both.exitCode, both.report?.findings[0]?.message.template]).toEqual([2, 'conflicting-options']);
    const choice = await runCli(['bundle', '--format', 'xml'], cwd);
    expect([choice.exitCode, choice.report?.findings[0]?.rule]).toEqual([2, 'IN-006']);
    const empty = await repository({ 'openapi.yaml': 'openapi: 3.1.0\n' });
    const missing = await runCli(['bundle'], empty);
    expect([missing.exitCode, missing.report?.findings[0]?.rule]).toEqual([3, 'RT-002']);
    const invalid = await repository({ 'aspec.yaml': 'format: 2\n' });
    expect((await runCli(['bundle'], invalid)).exitCode).toBe(2);
  });

  it('refuses an output inside the tree (IN-006 output-in-tree) and writes nothing', async () => {
    const cwd = await repository(CATALOG);
    const refused = [
      ['--out-dir', 'api'],
      ['--out-dir', 'schemas/out'],
      ['--out-dir', './examples'],
      ['--out-dir', 'securitySchemes'],
      ['--out-dir', 'types/x/..'],
      ['--out-dir', 'migrations'],
      ['--out-dir', 'Schemas'],
      ['--out-dir', 'API/x'],
      ['--out-dir', 'SecuritySchemes'],
      ['--out', 'OpenAPI.yaml'],
      ['--out', 'migrations/x.yaml'],
      ['--out', 'openapi.yaml'],
      ['--out', 'aspec.yaml'],
      ['--out', 'migrations.yaml'],
      ['--out', 'schemas/x.yaml', '--refs', 'keep-files'],
    ];
    for (const args of refused) {
      const run = await runCli(['bundle', ...args], cwd);
      expect([run.exitCode, run.report?.findings[0]?.message.template], args.join(' ')).toEqual([2, 'output-in-tree']);
      expect(run.report?.findings[0]?.actual).toEqual(args.slice(0, 2));
    }
    expect(await readdir(cwd)).not.toContain('dist');
    expect((await runCli(['bundle', '--out-dir', 'schemas-out'], cwd, { commands: [NO_ENGINE] })).exitCode).toBe(0);
    expect((await runCli(['bundle', '--out-dir', 'build/api'], cwd, { commands: [NO_ENGINE] })).exitCode).toBe(0);
  });

  it('stops with BD-004 (exit 4) when an output breaks an engine rule the tree passes', async () => {
    const cwd = await repository(CATALOG);
    let calls = 0;
    const broken = bundleModule(
      () => Promise.resolve({ findings: [], coverage: [] }),
      () => {
        calls += 1;
        const problem = { rule: 'OA-001', code: 'struct', pointer: '/paths' };
        return Promise.resolve(calls === 1 ? [] : [problem]);
      },
    );
    const run = await runCli(['bundle'], cwd, { commands: [broken] });
    expect(run.exitCode).toBe(4);
    expect(run.report?.findings.map((finding) => `${finding.rule} ${finding.message.template}`)).toEqual([
      'BD-004 lint',
      'BD-004 lint',
    ]);
    expect(await readdir(cwd)).not.toContain('dist');
  });

  it('runs the check stage first and stops on its errors or an incomplete analysis', async () => {
    const cwd = await repository(CATALOG);
    const error = createFinding(CORE_REGISTRY.require('RT-002'), { template: 'file-missing', file: 'x.yaml' });
    const blocked = await runCli(['bundle'], cwd, { commands: [bundleModule(hook([error], []))] });
    expect(blocked.exitCode).toBe(3);
    expect(await readdir(cwd)).not.toContain('dist');
    const failed: CoverageEntry = { stage: 'check/engine', state: 'failed', mandatory: true };
    const incomplete = await runCli(['bundle'], cwd, { commands: [bundleModule(hook([], [failed]))] });
    expect([incomplete.exitCode, incomplete.report?.coverage]).toEqual([6, [failed]]);
    expect(await readdir(cwd)).not.toContain('dist');
    const optional: CoverageEntry = { stage: 'check/history', state: 'failed', mandatory: false };
    const passing = await runCli(['bundle'], cwd, { commands: [bundleModule(hook([], [optional]))] });
    expect([passing.exitCode, passing.report?.coverage]).toEqual([0, [optional]]);
    expect(typeof register).toBe('function');
  });

  it('refuses a tree whose openapi.yaml declares a foreign jsonSchemaDialect (SC-010, issues-07)', async () => {
    const files = ordersFiles('shared');
    const root = (files['openapi.yaml'] ?? '').replace(
      'openapi: 3.1.0\n',
      'openapi: 3.1.0\njsonSchemaDialect: https://json-schema.org/draft/2019-09/schema\n',
    );
    const cwd = await repository({ ...files, 'openapi.yaml': root });
    const refused = await runCli(['bundle', '--out', 'out.yaml'], cwd);
    expect(refused.exitCode).toBe(1);
    expect(refused.report?.findings.map((item) => `${item.rule} ${item.message.template}`)).toContain(
      'SC-010 foreign-dialect',
    );
    expect(await readdir(cwd)).not.toContain('out.yaml');
  });

  it('stops on an edit no migration records (RV-016 from the check stage)', async () => {
    const repo = await ordersRepo();
    const order = 'schemas/Order.yaml';
    const changes = [{ file: order, add: [{ path: '/description', value: 'An order' }] }];
    await writeFile(join(repo.dir, 'migrations/LB-3101.yaml'), migrationText('LB-3101', repo.base, changes));
    expect((await runCli(['migration', 'apply'], repo.dir)).exitCode).toBe(0);
    const clean = await runCli(['bundle', '--out', 'out.yaml'], repo.dir);
    expect(clean.report?.coverage).toContainEqual(expect.objectContaining({ stage: 'check/recorded-changes' }));
    expect(clean.report?.findings.filter((item) => item.rule === 'RV-016')).toEqual([]);
    await writeFile(join(repo.dir, order), (await readText(repo.dir, order)).replace('An order', 'Edited'));
    const stopped = await runCli(['bundle', '--out', 'stopped.yaml'], repo.dir);
    expect(stopped.exitCode).toBe(1);
    expect(stopped.report?.findings.map((item) => item.rule)).toContain('RV-016');
    expect(await readdir(repo.dir)).not.toContain('stopped.yaml');
  });
});
