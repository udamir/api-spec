/**
 * End-to-end `aspec lint` on the built CLI (`node dist/aspec.mjs`, `@api-spec/lint` from its `dist`): the linter's own
 * output and exit status, worker processes (`--workers 2`, the pool's `worker.mjs` next to the bundle's chunks), the
 * `--report` envelope with `lint/` rule ids, the subcommands, and a configuration in the `lint:` section of
 * `aspec.yaml` (no aspec tree and no git needed).
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vite-plus/test';
import { ensureBuilt, runBuilt } from '../support/builtCli.ts';
import { tempDir } from '../support/tempDir.ts';

const API = (title: string): string =>
  `openapi: 3.1.0\ninfo:\n  title: ${title}\n  version: "1"\npaths:\n  /a:\n    get:\n      responses:\n        "200":\n          description: ok\n`;

async function project(): Promise<string> {
  const dir = await tempDir();
  await writeFile(join(dir.path, 'a.yaml'), API('a'));
  await writeFile(join(dir.path, 'b.yaml'), API('b'));
  return dir.path;
}

describe('aspec lint (built)', () => {
  beforeAll(() => {
    ensureBuilt();
  });

  it('lints with the default preset, in worker processes, and exits with the linter status', async () => {
    const cwd = await project();
    const one = await runBuilt(['lint', 'a.yaml', '-f', 'json', '-q', '--workers', '1', '--no-cache'], cwd);
    const two = await runBuilt(['lint', 'a.yaml', 'b.yaml', '-f', 'json', '-q', '--workers', '2', '--no-cache'], cwd);
    expect([one.exitCode, two.exitCode, one.stderr]).toEqual([0, 0, '']);
    expect(one.stdout).toContain('"code": "operation-description"');
    expect(two.stdout).toContain(join(cwd, 'b.yaml'));
    const failing = await runBuilt(['lint', 'a.yaml', '-q', '-F', 'warn'], cwd);
    expect(failing.exitCode).toBe(1);
    expect((await runBuilt(['lint', 'none.yaml'], cwd)).exitCode).toBe(3);
  });

  it("reports lint/ findings in aspec's envelope", async () => {
    const cwd = await project();
    const result = await runBuilt(['lint', 'a.yaml', '--report', 'json', '--no-cache'], cwd);
    expect(result.exitCode).toBe(0);
    expect(result.report?.command).toBe('lint');
    expect(result.report?.findings.some((finding) => finding.rule === 'lint/operation-description')).toBe(true);
  });

  it('reads the lint: section of aspec.yaml and runs the subcommands', async () => {
    const cwd = await project();
    await writeFile(
      join(cwd, 'aspec.yaml'),
      'lint:\n  extends: [[aspec:recommended, off]]\n  rules:\n    info-description: error\n',
    );
    const linted = await runBuilt(['lint', 'a.yaml', '-f', 'json', '-q', '--no-cache'], cwd);
    expect(linted.exitCode).toBe(1);
    expect(linted.stdout).toContain('"code": "info-description"');
    expect(linted.stdout).not.toContain('"code": "operation-description"');
    const printed = await runBuilt(['lint', 'config', 'print'], cwd);
    expect(printed.stdout).toContain('aspec.yaml');
    const explained = await runBuilt(['lint', 'explain', 'info-description'], cwd);
    expect(explained.stdout).toContain('info-description');
  });
});
