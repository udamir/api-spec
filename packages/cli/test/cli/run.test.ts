import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Command } from 'commander';
import { describe, expect, it } from 'vite-plus/test';
import { runCli } from '../support/runCli.ts';
import { tempDir } from '../support/tempDir.ts';
import { buildReport, defineRule } from '../../src/report/index.ts';
import { AspecError, sha256 } from '../../src/util/index.ts';
import { ordersRepo } from '../support/migrate.ts';
import packageJson from '../../package.json' with { type: 'json' };
import type { CliContext, CommandBody, CommandModule } from '../../src/cli/index.ts';

/** A command module whose body is given by the test. */
function fakeCommand(body: CommandBody, name = 'fake'): CommandModule {
  return {
    register(program: Command, ctx: CliContext) {
      program
        .command(name)
        .option('--flag', 'a flag')
        .action(() => ctx.action(name, body));
    },
  };
}

const passing: CommandBody = async (env) => ({
  report: buildReport({ command: 'fake', arguments: env.arguments, rules: env.rules, data: { cwd: env.cwd } }),
});

const own: CommandBody = async (env) => ({
  ...(await passing(env)),
  formats: { md: (report) => `# own ${report.command}\n` },
});
const withDocument: CommandBody = async (env) => ({ ...(await passing(env)), document: 'DOC\n' });
const missing: CommandBody = () =>
  Promise.reject(new AspecError('missing', { rule: 'RT-002', template: 'file-missing' }));
const crash: CommandBody = () => Promise.reject(new TypeError('boom'));
const odd: CommandBody = () => Promise.reject(Object.assign(new Error('no stack'), { stack: undefined }));
// oxlint-disable-next-line prefer-promise-reject-errors -- a non-Error rejection is the case under test
const thrown: CommandBody = () => Promise.reject('text');

describe('run', () => {
  it('prints help and the version without a report', async () => {
    const dir = await tempDir();
    const help = await runCli(['--help'], dir.path);
    expect(help.exitCode).toBe(0);
    expect(help.report).toBeUndefined();
    expect(help.stdout).toContain('Usage: aspec');
    expect(help.stdout).toContain('rules');
    const version = await runCli(['--version'], dir.path);
    expect(version).toMatchObject({ exitCode: 0, stdout: `${packageJson.version}\n` });
  });

  it('reports usage errors as IN-006 with exit 2', async () => {
    const dir = await tempDir();
    const unknown = await runCli(['bogus'], dir.path);
    expect(unknown.exitCode).toBe(2);
    expect(unknown.report?.findings[0]).toMatchObject({ rule: 'IN-006', message: { template: 'unknown-command' } });
    expect(unknown.stderr).toContain("unknown command 'bogus'");
    expect(unknown.stdout).toContain('aspec usage: failed (exit 2, config)');
    const option = await runCli(['rules', '--nope'], dir.path);
    expect(option.report?.findings[0]?.message.template).toBe('invalid-option');
    const none = await runCli([], dir.path);
    expect(none.exitCode).toBe(2);
    expect(none.report?.findings[0]?.message.template).toBe('missing-command');
    expect(none.report?.findings[0]?.actual).toBeUndefined();
    expect(none.stderr).toContain('Usage: aspec');
  });

  it('refuses a command that declares no action', async () => {
    const dir = await tempDir();
    const silent: CommandModule = { register: (program) => void program.command('silent').action(() => undefined) };
    const result = await runCli(['silent'], dir.path, { commands: [silent] });
    expect(result.report?.findings[0]?.message.template).toBe('missing-command');
  });

  it('reports a crash in an action handler as an internal failure', async () => {
    const dir = await tempDir();
    const broken: CommandModule = {
      register: (program) =>
        void program.command('broken').action(() => {
          throw new Error('handler bug');
        }),
    };
    const result = await runCli(['broken'], dir.path, { commands: [broken] });
    expect(result.exitCode).toBe(4);
    expect(result.report?.findings[0]?.rule).toBe('RT-001');
  });

  it('runs a command in --cwd and renders the default text report', async () => {
    const dir = await tempDir();
    await mkdir(join(dir.path, 'repo'));
    const result = await runCli(['fake', '--cwd', 'repo'], dir.path, { commands: [fakeCommand(passing)] });
    expect(result.exitCode).toBe(0);
    expect(result.report?.data).toEqual({ cwd: join(dir.path, 'repo') });
    expect(result.report?.arguments).toEqual(['fake', '--cwd', 'repo']);
    expect(result.stdout).toBe('aspec fake: passed (exit 0, success)\nfindings: 0 (E 0, N 0, W 0, I 0)\n');
  });

  it('writes several report targets, at most one to stdout', async () => {
    const dir = await tempDir();
    const result = await runCli(['fake', '--report', 'json,md=out/r.md,sarif=out/r.sarif'], dir.path, {
      commands: [fakeCommand(passing)],
    });
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ command: 'fake', exit: { code: 0 } });
    expect(await readFile(join(dir.path, 'out/r.md'), 'utf8')).toContain('### aspec fake: passed');
    expect(await readFile(join(dir.path, 'out/r.sarif'), 'utf8')).toContain('"version": "2.1.0"');
    const twice = await runCli(['fake', '--report', 'json,text'], dir.path, { commands: [fakeCommand(passing)] });
    expect(twice.exitCode).toBe(2);
    expect(twice.report?.findings[0]?.message.template).toBe('report-targets');
    const unknown = await runCli(['fake', '--report', 'html'], dir.path, { commands: [fakeCommand(passing)] });
    expect(unknown.report?.findings[0]?.message.template).toBe('unknown-format');
  });

  it('exits 4 when a report file cannot be written', async () => {
    const dir = await tempDir();
    await writeFile(join(dir.path, 'blocker'), 'x');
    const result = await runCli(['fake', '--report', 'json=blocker/r.json'], dir.path, {
      commands: [fakeCommand(passing)],
    });
    expect(result.exitCode).toBe(4);
    expect(result.stderr).toContain('report file could not be written');
    expect(result.stderr).toMatch(/ENOTDIR|EEXIST|ENOENT/);
  });

  it('names an unknown cause of a report file that could not be written', async () => {
    const dir = await tempDir();
    const { run } = await import('../../src/cli/index.ts');
    const { bufferIo } = await import('../support/runCli.ts');
    const failing = [new Error('no code'), 'text'];
    // oxlint-disable-next-line prefer-promise-reject-errors -- a non-Error rejection is the case under test
    const io = { ...bufferIo(dir.path), writeFile: () => Promise.reject(failing.shift()) };
    const result = await run(['fake', '--report', 'json=r.json,md=r.md'], io, { commands: [fakeCommand(passing)] });
    expect(result.exitCode).toBe(4);
    expect(io.err.join('')).toContain('could not be written (unknown)');
  });

  it('sends a document to stdout and an explicit report to stderr', async () => {
    const dir = await tempDir();
    const quiet = await runCli(['fake'], dir.path, { commands: [fakeCommand(withDocument)] });
    expect(quiet).toMatchObject({ stdout: 'DOC\n', stderr: '' });
    const loud = await runCli(['fake', '--report', 'text'], dir.path, { commands: [fakeCommand(withDocument)] });
    expect(loud.stdout).toBe('DOC\n');
    expect(loud.stderr).toContain('aspec fake: passed');
  });

  it('uses a command-specific renderer for a format and the generic one for the others', async () => {
    const dir = await tempDir();
    const md = await runCli(['fake', '--report', 'md'], dir.path, { commands: [fakeCommand(own)] });
    expect(md.stdout).toBe('# own fake\n');
    const text = await runCli(['fake'], dir.path, { commands: [fakeCommand(own)] });
    expect(text.stdout).toContain('aspec fake: passed');
  });

  it('turns thrown errors into findings with their exit codes', async () => {
    const dir = await tempDir();
    const result = await runCli(['fake'], dir.path, { commands: [fakeCommand(missing)] });
    expect(result.exitCode).toBe(3);
    expect(result.report?.findings[0]?.rule).toBe('RT-002');

    const internal = await runCli(['fake', '--report', 'json'], dir.path, { commands: [fakeCommand(crash)] });
    expect(internal.exitCode).toBe(4);
    expect(internal.report?.findings[0]).toMatchObject({ rule: 'RT-001', message: { template: 'exception' } });
    expect(internal.stderr).toContain('TypeError: boom');
    expect(internal.stdout).not.toContain('boom');

    expect((await runCli(['fake'], dir.path, { commands: [fakeCommand(odd)] })).stderr).toContain('no stack');
    expect((await runCli(['fake'], dir.path, { commands: [fakeCommand(thrown)] })).stderr).toContain('text');
  });

  it('refuses a missing --cwd with RT-002 and keeps the path as given', async () => {
    const dir = await tempDir();
    const gone = await runCli(['fake'], join(dir.path, 'gone'), { commands: [fakeCommand(passing)] });
    expect(gone.report?.findings[0]).toMatchObject({ rule: 'RT-002', actual: '.' });
    await writeFile(join(dir.path, 'file'), 'x');
    for (const cwd of ['missing', 'file']) {
      const result = await runCli(['fake', '--cwd', cwd], dir.path, { commands: [fakeCommand(passing)] });
      expect(result.exitCode).toBe(3);
      expect(result.report?.findings[0]).toMatchObject({ rule: 'RT-002', actual: cwd });
    }
  });

  it('recovers an interrupted transaction before a writing command and adds RT-007 to its report', async () => {
    const dir = await tempDir();
    await writeFile(join(dir.path, 'new.yaml'), 'half-written');
    await mkdir(join(dir.path, '.aspec/txn/t1'), { recursive: true });
    const operations = [{ index: 0, path: 'new.yaml', before: null, after: 'h' }];
    await writeFile(
      join(dir.path, '.aspec/txn/t1/journal.json'),
      JSON.stringify({ format: 'aspec-txn/1', id: 't1', command: 'init', state: 'applying', operations, done: [] }),
    );
    const warning = defineRule({
      id: 'ZZ-002',
      level: 'W',
      title: 'z',
      description: 'z',
      fixability: 'manual',
      action: 'a',
      templates: { t: 'T.' },
    });
    const warned: CommandBody = async (env) => {
      const finding = (await import('../../src/report/index.ts')).createFinding(warning, { template: 't' });
      return { report: buildReport({ command: 'init', findings: [finding], rules: env.rules }) };
    };
    const options = { commands: [fakeCommand(warned, 'init')], ruleSets: [[warning]] };
    const result = await runCli(['init'], dir.path, options);
    expect(result.exitCode).toBe(0);
    expect(result.report?.findings.map((item) => item.rule)).toEqual(['RT-007', 'ZZ-002']);
    expect(result.report?.counts).toEqual({
      total: 2,
      byLevel: { E: 0, N: 0, W: 1, I: 1 },
      byRule: { 'RT-007': 1, 'ZZ-002': 1 },
    });
    await expect(readFile(join(dir.path, 'new.yaml'))).rejects.toThrow();
    expect((await runCli(['init'], dir.path, options)).report?.findings).toHaveLength(1);
  });

  it('reports a half-written tree in read-only commands (RT-008) and recovers it only in writing ones', async () => {
    const repo = await ordersRepo();
    const order = 'schemas/Order.yaml';
    const original = await readFile(join(repo.dir, order));
    const journal = async (state: string, command: string): Promise<void> => {
      await mkdir(join(repo.dir, '.aspec/txn/t1/backup'), { recursive: true });
      await writeFile(join(repo.dir, '.aspec/txn/t1/backup/0'), original);
      const operations = [{ index: 0, path: order, before: sha256(original), after: sha256('half') }];
      const text = JSON.stringify({ format: 'aspec-txn/1', id: 't1', command, state, operations, done: [] });
      await writeFile(join(repo.dir, '.aspec/txn/t1/journal.json'), text);
    };
    await journal('applying', 'migration capture');
    await writeFile(join(repo.dir, order), 'half');
    for (const args of [['check'], ['check', '--strict'], ['fix', '--plan'], ['bundle', '--out-dir', 'out']]) {
      const run = await runCli([...args, '--report', 'json'], repo.dir);
      expect(run.exitCode, args.join(' ')).toBe(3);
      expect(run.report?.findings).toMatchObject([
        {
          rule: 'RT-008',
          actual: { id: 't1', command: 'migration capture', files: [order] },
          remediation: { command: 'aspec migration capture' },
        },
      ]);
    }
    // read-only: nothing was touched
    expect(await readFile(join(repo.dir, order), 'utf8')).toBe('half');
    await expect(readFile(join(repo.dir, 'out/bundle.json'))).rejects.toThrow();
    await journal('applying', 'init');
    const unknown = await runCli(['check', '--report', 'json'], repo.dir);
    expect(unknown.report?.findings[0]?.remediation.command).toBe('aspec migration apply');
    const fixed = await runCli(['fix', '--write', '--report', 'json'], repo.dir);
    expect(fixed.report?.findings.map((item) => item.rule)).toContain('RT-007');
    expect(await readFile(join(repo.dir, order))).toEqual(original);
    // a journal that wrote nothing yet, or everything, leaves the tree whole: check runs
    await journal('prepared', 'migration apply');
    expect((await runCli(['check'], repo.dir)).exitCode).toBe(0);
    await writeFile(join(repo.dir, '.aspec/txn/t1/journal.json'), 'not json');
    await mkdir(join(repo.dir, '.aspec/txn/t2'));
    expect((await runCli(['check'], repo.dir)).exitCode).toBe(0);
  });

  it('uses rule sets given in options for exit conditions', async () => {
    const dir = await tempDir();
    const rule = defineRule({
      id: 'ZZ-001',
      level: 'N',
      title: 'z',
      description: 'z',
      fixability: 'safe',
      action: 'a',
      templates: { t: 'T.' },
    });
    const normalizing: CommandBody = async (env) => {
      const finding = (await import('../../src/report/index.ts')).createFinding(rule, { template: 't' });
      return { report: buildReport({ command: 'fake', findings: [finding], rules: env.rules }) };
    };
    const result = await runCli(['fake'], dir.path, { commands: [fakeCommand(normalizing)], ruleSets: [[rule]] });
    expect(result.exitCode).toBe(5);
  });

  it('defaults to the system clock and the discovered commands', async () => {
    const dir = await tempDir();
    const { run } = await import('../../src/cli/index.ts');
    const { bufferIo } = await import('../support/runCli.ts');
    const io = bufferIo(dir.path);
    const result = await run(['rules', 'IN-001'], io);
    expect(result.exitCode).toBe(0);
    expect(io.out.join('')).toContain('# IN-001 syntax');
    let now: Date | undefined;
    const clocked: CommandBody = async (env) => {
      now = env.clock();
      return passing(env);
    };
    await run(['fake'], io, { commands: [fakeCommand(clocked)] });
    expect(now).toBeInstanceOf(Date);
  });
});
