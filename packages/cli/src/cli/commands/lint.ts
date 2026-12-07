/**
 * `aspec lint` (formerly the `fast-lint` command): lints OpenAPI, AsyncAPI, Arazzo and protobuf
 * documents with Spectral, Redocly, vacuum and buf configurations, `aspec-lint.yaml` (or the `lint:` section of
 * `aspec.yaml`) or the built-in presets. The group: `aspec lint [documents..]` (Spectral CLI 6.17.1's flags, globs,
 * stdin, `--format`/`--output`, `--compat`, `--workers`, caches, ignore files), `aspec lint explain <rule-id>`,
 * `aspec lint migrate`, `aspec lint config print`; `aspec lint --help` prints the linter's own help.
 *
 * The arguments after `lint` go to the linter's parser as written (aspec's `--report` and `--cwd` taken out), so its
 * flags, messages and exit statuses are the linter's: 0 clean, 1 results at or above `--fail-severity`, 2 usage or
 * configuration, 3 a missing file, 4 an internal failure. The command needs no aspec tree and no
 * git (no repository-root check, no transaction recovery). The command group (`src/lint-command/`) and `@api-spec/lint` are
 * imported only when the command runs, so no other command loads the linter. `--report` adds aspec's report envelope (`lintReport.ts`); while a report goes to
 * standard output the linter's own output there is left out (its `--output` files are still written).
 */
import type * as LintCommand from '../../lint-command/index.ts';
import type { Command } from 'commander';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';
import { lintReport, type LintResultShape } from '../lintReport.ts';
import { parseReportTargets } from '../reportTargets.ts';

/** The linter's subcommands; anything else after `lint` is a lint of documents. */
const SUBCOMMANDS: ReadonlySet<string> = new Set(['explain', 'migrate', 'config']);

/** aspec's global options that take a value. */
const GLOBALS: ReadonlySet<string> = new Set(['--report', '--cwd']);

function isGlobal(item: string): boolean {
  return GLOBALS.has(item.replace(/=.*$/s, ''));
}

/** The arguments after the `lint` command (the first argument that is not an option), without aspec's globals. */
export function lintArguments(argv: readonly string[]): string[] {
  const out: string[] = [];
  let value = false;
  let seen = false;
  for (const item of argv) {
    if (value) value = false;
    else if (isGlobal(item)) value = !item.includes('=');
    else if (seen) out.push(item);
    else seen = !item.startsWith('-');
  }
  return out;
}

/** The linter's argv: a subcommand as written (`explain <id>`), else `lint <arguments>`. */
export function linterArgv(args: readonly string[]): string[] {
  const [first] = args;
  return first !== undefined && SUBCOMMANDS.has(first) ? [...args] : ['lint', ...args];
}

/** The `--report` value of argv, when given. */
function reportOption(argv: readonly string[]): string | undefined {
  const index = argv.findIndex((item) => item === '--report' || item.startsWith('--report='));
  const item = argv[index];
  if (item === undefined) return undefined;
  return item.includes('=') ? item.slice(item.indexOf('=') + 1) : argv[index + 1];
}

/**
 * What `--report` asks of the run: whether there is a report (then the results become findings), and whether it goes
 * to standard output (then the linter's own standard output is left out).
 */
function reportOf(argv: readonly string[]): { readonly findings: boolean; readonly quiet: boolean } {
  const spec = reportOption(argv);
  if (spec === undefined) return { findings: false, quiet: false };
  return { findings: true, quiet: parseReportTargets(spec).some((target) => target.file === undefined) };
}

/** The command group (`src/lint-command/`), imported when the command runs. */
export type LintModule = typeof LintCommand;

const loadLinter = (): Promise<LintModule> => import('../../lint-command/index.ts');

/** Runs the linter in the environment's directory, through aspec's console. */
export async function runLint(env: CommandEnv, load: () => Promise<LintModule> = loadLinter): Promise<CommandResult> {
  const { processIO, run } = await load();
  const { findings, quiet } = reportOf(env.arguments);
  const results: LintResultShape[] = [];
  const io = {
    ...processIO(process),
    cwd: env.cwd,
    stdout: (text: string) => Promise.resolve(quiet ? undefined : env.io.stdout(text)),
    stderr: (text: string) => Promise.resolve(env.io.stderr(text)),
  };
  const argv = linterArgv(lintArguments(env.arguments));
  const status = await run(argv, io, findings ? { results: (found) => results.push(...found) } : {});
  return lintReport(env, { status, results, written: true });
}

export function register(program: Command, ctx: CliContext): void {
  program
    .command('lint')
    .description(
      'lint OpenAPI, AsyncAPI, Arazzo and protobuf documents (Spectral, Redocly, vacuum, buf); aspec lint --help for more',
    )
    .argument('[arguments...]', 'documents and the linter options (aspec lint --help)')
    .helpOption(false)
    .allowUnknownOption()
    .allowExcessArguments()
    .action(() => {
      ctx.action('lint', (env) => runLint(env));
    });
}
