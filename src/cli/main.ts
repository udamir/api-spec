#!/usr/bin/env node
/**
 * apicli entry (DD §6.19). Commands live in ./commands/, one file per command, each exporting
 * `register(program: Command, cli: Cli): void`. Tracks add commands by adding a file there; main discovers them.
 */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Command, CommanderError } from 'commander';
import { APICLI_VERSION, type Report } from '../report/envelope.ts';
import { emit, log, parseReportOption, usageReport, UsageError, type ReportTarget } from './context.ts';

export interface Cli {
  /** run a command body that returns a report; renders it to the requested formats and sets the exit code */
  run(command: string, reportSpec: string | undefined, body: () => Promise<Report>, opts?: { formats?: ReportTarget['format'][]; rules?: { id: string; title: string; level: string }[] }): Promise<void>;
  args: string[];
}

export function createProgram(argv: string[]): { program: Command; cli: Cli } {
  const program = new Command('apicli').version(APICLI_VERSION).exitOverride().showHelpAfterError(false);
  program.configureOutput({ writeOut: (s) => process.stderr.write(s), writeErr: (s) => process.stderr.write(s) });
  const cli: Cli = {
    args: argv.slice(2),
    async run(command, spec, body, opts = {}) {
      let targets: ReportTarget[];
      try { targets = parseReportOption(spec, opts.formats); } catch (e) {
        process.exitCode = emit(usageReport(command, cli.args, (e as Error).message), [{ format: 'text' }]);
        return;
      }
      let r: Report;
      try { r = await body(); } catch (e) {
        if (e instanceof UsageError) r = usageReport(command, cli.args, e.message);
        else {
          log(`internal error: ${(e as Error).stack ?? e}`);
          const { buildReport } = await import('../report/envelope.ts');
          r = buildReport({ command, arguments: cli.args, findings: [], conditions: ['internal'] });
        }
      }
      process.exitCode = emit(r, targets, opts.rules);
    },
  };
  return { program, cli };
}

export async function registerCommands(program: Command, cli: Cli): Promise<void> {
  const dir = join(dirname(fileURLToPath(import.meta.url)), 'commands');
  for (const f of readdirSync(dir).filter((x) => /\.(ts|js|mjs)$/.test(x) && !x.endsWith('.d.ts')).sort()) {
    const m = (await import(pathToFileURL(join(dir, f)).href)) as { register?: (p: Command, c: Cli) => void };
    m.register?.(program, cli);
  }
}

export async function main(argv = process.argv): Promise<void> {
  const { program, cli } = createProgram(argv);
  await registerCommands(program, cli);
  try {
    await program.parseAsync(argv);
  } catch (e) {
    if (e instanceof CommanderError) {
      if (e.code === 'commander.helpDisplayed' || e.code === 'commander.version') { process.exitCode = 0; return; }
      process.exitCode = 2;
      return;
    }
    if (e instanceof UsageError) { log(e.message); process.exitCode = 2; return; }
    log(`internal error: ${(e as Error).stack ?? e}`);
    process.exitCode = 4;
  }
}

process.on('SIGINT', () => { process.exitCode = 130; process.exit(130); });

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main();
