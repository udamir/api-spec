/**
 * `apicli merge-file [--inner] <base> <ours> <theirs> [<marker-size>] [<path>] [<S> <X> <Y>]` (HLD §6.7): the git
 * merge driver through the full CLI. Not for direct use; `apicli git install` points git at the small driver bundle.
 * Keeps git's contract: exit 0 (clean) or 1 (conflicts). An internal error falls back to `git merge-file` and exits 1,
 * as the installed wrapper does.
 */
import { spawnSync } from 'node:child_process';
import type { Command } from 'commander';
import { parseDriverArgs, runDriver } from '../../merge/driver.ts';
import { log } from '../context.ts';
import type { Cli } from '../main.ts';

export async function mergeFileMain(argv: string[]): Promise<number> {
  try {
    const code = await runDriver(argv);
    return code === 0 ? 0 : 1;
  } catch (e) {
    let a;
    try { a = parseDriverArgs(argv); } catch { log((e as Error).message); return 1; }
    log(`merge driver failed (${(e as Error).message}); using git merge-file for ${a.P}`);
    spawnSync('git', ['merge-file', '--diff3', `--marker-size=${a.L}`, '-L', 'current', '-L', 'base', '-L', 'incoming', a.A, a.O, a.B], { stdio: 'inherit' });
    return 1;
  }
}

export function register(program: Command, cli: Cli): void {
  program.command('merge-file', { hidden: false }).description('git merge driver (not for direct use): [--inner] <base> <ours> <theirs> [<marker-size>] [<path>]')
    .helpOption(false)
    .allowUnknownOption(true)
    .argument('[args...]')
    .action(async () => {
      const i = cli.args.indexOf('merge-file');
      process.exitCode = await mergeFileMain(cli.args.slice(i + 1));
    });
}
