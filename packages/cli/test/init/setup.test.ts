import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vite-plus/test';
import { initOptions as options } from '../support/initOptions.ts';
import { tempDir } from '../support/tempDir.ts';
import { memoryStore } from '../support/tree.ts';
import { FsStore } from '../../src/store/index.ts';
import { isAspecError } from '../../src/util/index.ts';
import { treeExistsFindings } from '../../src/init/existing.ts';
import { fetchText, runInit } from '../../src/init/init.ts';
import { choice, kebabName, parseNameMap, parseOperationIds } from '../../src/init/options.ts';
import { codeOwnersHost, repositorySetup } from '../../src/init/repository.ts';
import {
  ATTRIBUTES_HEADER,
  attributeLines,
  codeOwnerLines,
  manifestText,
  manifestValue,
  missingAttributes,
  withLines,
} from '../../src/init/setup.ts';
import { locateInput } from '../../src/init/source.ts';

const LAYOUT = { apiFolder: 'api', stripApiPathPrefix: '' };

describe('options', () => {
  it('parses --operation-id and --name-map pairs', () => {
    expect([...parseOperationIds(['GET /a/{id}=getA', 'POST born=postBorn'])]).toEqual([
      ['GET /a/{}', 'getA'],
      ['webhook POST born', 'postBorn'],
    ]);
    expect([...parseNameMap(['Interval type=IntervalType'])]).toEqual([['Interval type', 'IntervalType']]);
    for (const bad of ['GET /a', '=x', 'GET /a=', 'get /a=x']) {
      let rule: string | undefined;
      try {
        parseOperationIds([bad]);
      } catch (error) {
        rule = isAspecError(error) ? error.seed.rule : undefined;
      }
      expect(rule, bad).toBe('IN-006');
    }
    expect(() => parseNameMap(['A'])).toThrow();
  });

  it('checks choices and makes kebab names', () => {
    expect(choice('shared', ['isolated', 'shared'], '--mode')).toBe('shared');
    try {
      choice('both', ['isolated', 'shared'], '--mode');
    } catch (error) {
      expect(isAspecError(error) && error.seed.actual).toBe('--mode both');
    }
    expect(kebabName('Orders API v2')).toBe('orders-api-v2');
    expect(kebabName('***')).toBe('api');
  });
});

describe('repository setup', () => {
  it('writes the manifest with non-default settings only', () => {
    expect(manifestValue({ name: 'a', mode: 'isolated' })).toEqual({ format: 1, name: 'a', sharing: 'isolated' });
    expect(
      manifestValue({
        name: 'a',
        mode: 'shared',
        apiFolder: '/v1api',
        stripApiPathPrefix: '/api/{version}/',
        init: { input: 'in.yaml', sourceDialect: '3.0' },
      }),
    ).toEqual({
      format: 1,
      name: 'a',
      apiFolder: '/v1api',
      stripApiPathPrefix: '/api/{version}/',
      sharing: 'shared',
      init: { input: 'in.yaml', sourceDialect: '3.0' },
    });
    expect(manifestText({ name: 'a', mode: 'shared', stripApiPathPrefix: '' })).toBe(
      'format: 1\nname: a\nsharing: shared\n',
    );
  });

  it('routes tree files to the merge driver and marks generated files on request', () => {
    expect(attributeLines(LAYOUT, false)).toEqual([
      '/aspec.yaml merge=aspec text eol=lf',
      '/openapi.yaml merge=aspec text eol=lf',
      '/api/**/*.yaml merge=aspec text eol=lf',
      '/schemas/**/*.yaml merge=aspec text eol=lf',
      '/examples/**/*.yaml merge=aspec text eol=lf',
      '/securitySchemes/**/*.yaml merge=aspec text eol=lf',
      '/types/**/*.yaml merge=aspec text eol=lf',
      '/migrations/*.yaml merge=aspec text eol=lf',
      '/migrations.yaml merge=union text eol=lf',
    ]);
    expect(attributeLines(LAYOUT, true)[1]).toBe(
      '/openapi.yaml merge=aspec text eol=lf linguist-generated gitlab-generated',
    );
    expect(missingAttributes(undefined, LAYOUT)).toHaveLength(9);
    const text = `${attributeLines(LAYOUT, true).join('\n')}\n`;
    expect(missingAttributes(text, LAYOUT)).toEqual([]);
  });

  it('appends missing lines after a header and keeps existing content', () => {
    expect(withLines(undefined, ['a', 'b'], 'h')).toBe('h\na\nb\n');
    expect(withLines('x', ['a'], 'h')).toBe('x\nh\na\n');
    expect(withLines('h\na\n', ['a', 'b'], 'h')).toBe('h\na\nb\n');
    expect(withLines('a\n', ['a'])).toBe('a\n');
    expect(withLines('', ['a'])).toBe('a\n');
  });

  it('writes code-owner entries for GitHub and GitLab', () => {
    expect(codeOwnerLines('team', 'github')).toEqual([
      '/aspec.yaml @team',
      '/schemas/ @team',
      '/types/ @team',
      '/examples/ @team',
      '/securitySchemes/ @team',
      '/.github/workflows/ @team',
      '/CODEOWNERS @team',
    ]);
    expect(codeOwnerLines('@org/api', 'gitlab').at(-1)).toBe('/.gitlab/CODEOWNERS @org/api');
    expect(codeOwnerLines('dev@example.com', 'gitlab')[0]).toBe('/aspec.yaml dev@example.com');
  });

  it('detects the code-owner host and stages the setup files', async () => {
    expect(await codeOwnersHost(memoryStore({}))).toBe('github');
    expect(await codeOwnersHost(memoryStore({ '.gitlab-ci.yml': 'x' }))).toBe('gitlab');
    expect(await codeOwnersHost(memoryStore({ '.gitlab/merge_request_templates/a.md': 'x' }))).toBe('gitlab');
    const store = memoryStore({ '.gitignore': 'node_modules/\n', '.gitattributes': '*.png binary\n' });
    const none = await repositorySetup(store, { gitSetup: false, collapseGenerated: false }, LAYOUT);
    expect(none).toEqual([['.gitignore', 'node_modules/\ndist/\n.aspec/\n']]);
    const all = await repositorySetup(store, { gitSetup: true, collapseGenerated: false, codeowners: 'team' }, LAYOUT);
    expect(all.map(([path]) => path)).toEqual(['.gitignore', '.gitattributes', 'CODEOWNERS']);
    expect(all[1]?.[1].startsWith(`*.png binary\n${ATTRIBUTES_HEADER}\n`)).toBe(true);
    const noOwners = await repositorySetup(store, { gitSetup: true, collapseGenerated: true }, LAYOUT);
    expect(noOwners.map(([path]) => path)).toEqual(['.gitignore', '.gitattributes']);
  });
});

describe('input location', () => {
  const remote = { allowRemote: false, fetchText: (): Promise<string> => Promise.resolve('') };

  it('bounds the input by the repository, the working directory or its own folder', () => {
    const roots = { cwd: '/work', out: '/work/repo' };
    expect(locateInput('repo/c/a.yaml', roots, remote)).toMatchObject({ entry: 'c/a.yaml', recorded: 'c/a.yaml' });
    expect(locateInput('in/a.yaml', roots, remote)).toMatchObject({ entry: 'in/a.yaml', recorded: 'in/a.yaml' });
    expect(locateInput('/elsewhere/x/a.yaml', roots, remote)).toMatchObject({ entry: 'a.yaml', recorded: 'a.yaml' });
    expect(locateInput('https://h.test/a.yaml', roots, remote)).toMatchObject({
      entry: 'https://h.test/a.yaml',
      recorded: 'https://h.test/a.yaml',
    });
  });
});

describe('existing trees and init without an input', () => {
  it('finds any tree file', async () => {
    expect(await treeExistsFindings(memoryStore({ 'README.md': 'x' }), 'api')).toEqual([]);
    const found = await treeExistsFindings(memoryStore({ 'types/T.yaml': 'x', 'migrations.yaml': 'x' }), 'api');
    expect(found.map((finding) => finding.actual)).toEqual([['migrations.yaml', 'types/T.yaml']]);
  });

  it('creates an empty tree with --name and refuses without it', async () => {
    const dir = (await tempDir()).path;
    const refused = await runInit(options(dir));
    expect(refused.findings.map((finding) => finding.rule)).toEqual(['IN-006']);
    const result = await runInit(
      options(dir, { name: 'payments-api', mode: 'shared', gitSetup: true, apiFolder: '/endpoints' }),
    );
    expect(result.data).toMatchObject({ status: 'committed', input: null, files: ['openapi.yaml'] });
    expect(await readFile(join(dir, 'aspec.yaml'), 'utf8')).toBe(
      'format: 1\nname: payments-api\napiFolder: /endpoints\nsharing: shared\n',
    );
    expect(await readFile(join(dir, 'openapi.yaml'), 'utf8')).toContain('title: payments-api');
    expect(await readFile(join(dir, '.gitattributes'), 'utf8')).toContain('/endpoints/**/*.yaml merge=aspec');
    expect(await readFile(join(dir, 'migrations/.gitkeep'), 'utf8')).toBe('');
    const again = await runInit(options(dir, { name: 'payments-api' }));
    expect(again.findings.map((finding) => finding.rule)).toEqual(['IT-006']);
  });

  it('refuses an invalid API name or folder through the manifest schema (IN-006)', async () => {
    const dir = (await tempDir()).path;
    const result = await runInit(options(dir, { name: 'Bad Name' }));
    expect(result.findings.map((finding) => finding.rule)).toEqual(['IN-006']);
  });

  it('rethrows unexpected failures', async () => {
    const dir = (await tempDir()).path;
    await writeFile(join(dir, 'blocker'), 'x');
    await expect(runInit(options(join(dir, 'blocker'), { name: 'a' }))).rejects.toThrow();
  });

  it('refuses the gate for webhook path-level fields the tree cannot hold (RT-006, nothing written)', async () => {
    const dir = (await tempDir()).path;
    const input = [
      'openapi: 3.1.0',
      'info: {title: Hooks, version: "1"}',
      'webhooks:',
      '  born:',
      '    summary: Born',
      '    post:',
      '      operationId: born',
      '      responses: {"200": {description: ok}}',
    ].join('\n');
    await writeFile(join(dir, 'hooks.yaml'), input);
    const result = await runInit(options(dir, { input: 'hooks.yaml' }));
    expect(result.data['status']).toBe('refused');
    expect(result.findings.filter((finding) => finding.rule === 'RT-006').length).toBeGreaterThan(1);
    expect(await new FsStore(dir).list()).toEqual(['hooks.yaml']);
  });

  it('names the API after the title and records the strip prefix', async () => {
    const dir = (await tempDir()).path;
    await mkdir(join(dir, 'c'));
    await writeFile(join(dir, 'c/a.yaml'), 'openapi: 3.1.0\ninfo: {title: Shop API, version: "1"}\npaths: {}\n');
    const result = await runInit(
      options(dir, { input: 'c/a.yaml', stripApiPathPrefix: '/api/{version}/', dryRun: true }),
    );
    expect(result.data['status']).toBe('planned');
    const noInfo = (await tempDir()).path;
    await writeFile(join(noInfo, 'a.yaml'), 'openapi: 3.1.0\npaths: {}\n');
    expect((await runInit(options(noInfo, { input: 'a.yaml', dryRun: true }))).data['status']).toBe('planned');
  });
});

describe('the default remote fetch', () => {
  it('reads text and refuses HTTP errors', async () => {
    const original = globalThis.fetch;
    try {
      globalThis.fetch = (input) => {
        const ok = typeof input === 'string' && input.endsWith('ok');
        return Promise.resolve(new Response(ok ? 'body' : 'no', { status: ok ? 200 : 404 }));
      };
      expect(await fetchText('https://h.test/ok')).toBe('body');
      await expect(fetchText('https://h.test/missing')).rejects.toThrow('HTTP 404');
    } finally {
      globalThis.fetch = original;
    }
  });
});
