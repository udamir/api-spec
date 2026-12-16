// `--generate-ignore-file`, `--report-unused-suppressions` and the notes of ignore files on the command line.

import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import type { CliIO } from '../../src/lint-command/io.ts';
import { run } from '../../src/lint-command/run.ts';

let base = '';

const API = `openapi: 3.0.3
info:
  title: t
  version: "1"
paths:
  /pets:
    get:
      operationId: listPets
      responses:
        "200":
          description: ok
`;

const PROTO = 'syntax = "proto3";\npackage shop.v1;\nmessage Item { string itemName = 1; }\n';

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'aspec-lint-cli-ignore-')));
  mkdirSync(join(base, 'proto'));
  writeFileSync(join(base, 'aspec-lint.yaml'), 'rules:\n  operation-summary: error\n');
  writeFileSync(join(base, 'a.yaml'), API);
  writeFileSync(join(base, 'proto/shop.proto'), PROTO);
});

afterAll(() => rmSync(base, { recursive: true, force: true }));

const execute = async (argv: string[], stdin?: string) => {
  const recorded = { status: -1, out: '', err: '' };
  const io: CliIO = {
    cwd: base,
    stdinIsTTY: stdin === undefined,
    color: false,
    errorColor: false,
    env: { ASPEC_LINT_CACHE_DIR: join(base, '.cache') },
    stdout: (text) => {
      recorded.out += text;
      return Promise.resolve();
    },
    stderr: (text) => {
      recorded.err += text;
      return Promise.resolve();
    },
    readStdin: () => Promise.resolve(stdin ?? ''),
    writeFile: () => Promise.resolve(),
  };
  recorded.status = await run(argv, io);
  return recorded;
};

const IGNORE = () => join(base, '.aspec-lint-ignore.yaml');

describe('ignore files on the command line', () => {
  it('--generate-ignore-file writes every result, reports nothing and exits 0', async () => {
    expect(await execute(['lint', 'a.yaml'])).toMatchObject({ status: 1 });
    expect(await execute(['lint', 'a.yaml', 'proto/shop.proto', '--generate-ignore-file'])).toMatchObject({
      status: 0,
      out: '',
      err: expect.stringMatching(/Explicitly ignored \d+ problems?\.\n/),
    });
    const written = readFileSync(IGNORE(), 'utf8');
    expect(written).toMatch(/^a\.yaml:\n {2}operation-summary:\n {4}- "#\/paths\/~1pets\/get[^"]*"\n/m);
    const clean = await execute(['lint', 'a.yaml', '--report-unused-suppressions']);
    expect(clean.status).toBe(0);
    expect(clean.err).not.toContain('Note:');
    const quiet = await execute(['lint', 'a.yaml', '--generate-ignore-file', '-q']);
    expect(quiet).toMatchObject({ status: 0, out: '' });
    expect(quiet.err).not.toContain('Explicitly ignored');
  });

  it('--report-unused-suppressions lists entries that suppressed nothing; unreadable entries are noted', async () => {
    const generated = readFileSync(IGNORE(), 'utf8');
    writeFileSync(
      IGNORE(),
      `${generated.replace('operation-summary:\n', 'operation-summary:\n    - "#/x"\n')}b.yaml: 1\n`,
    );
    const { status, err } = await execute(['lint', 'a.yaml', '--report-unused-suppressions']);
    expect(status).toBe(0);
    expect(err).toMatch(
      new RegExp(
        `Note: ignore file ${IGNORE().replaceAll('.', '\\.')}: line \\d+: "b\\.yaml": not a mapping of rules to pointers\n` +
          `Note: unused suppression in ${IGNORE().replaceAll('.', '\\.')}: a\\.yaml operation-summary #/x\n`,
      ),
    );
    expect((await execute(['lint', 'a.yaml', '-q'])).err).not.toContain('Note:');
    await expect(execute(['lint', 'a.yaml', '--generate-ignore-file'])).resolves.toMatchObject({ status: 2 });
    writeFileSync(IGNORE(), 'a.yaml:\n  operation-summary:\n    - "#/x"\n    - "#/y"\n');
    expect((await execute(['lint', 'a.yaml', '--generate-ignore-file'])).err).toContain(
      'Explicitly ignored 1 problem.\n',
    );
  });

  it('--generate-ignore-file does not read stdin', async () => {
    const { status, err } = await execute(['lint', '--generate-ignore-file'], API);
    expect(status).toBe(2);
    expect(err).toContain('--generate-ignore-file needs documents: stdin is not read');
  });

  it('counts problems in the plural', async () => {
    writeFileSync(join(base, 'two.yaml'), API.replace('    get:', '    post:\n      responses: {}\n    get:'));
    expect((await execute(['lint', 'two.yaml', '--generate-ignore-file'])).err).toContain(
      'Explicitly ignored 2 problems.\n',
    );
  });
});
