/**
 * The git merge driver as git runs it (AD §12.5, `aspec git doctor`): the common git directory of a clone, and one run
 * of a configured driver command line on a fixture. git runs a driver through the shell with `%O`, `%A`, `%B`, `%P`
 * replaced by the ancestor, current and other files and the path; the driver writes its result into `%A` and exits 0
 * for a clean merge.
 */
import { spawn } from 'node:child_process';
import { getOr } from '../util/index.ts';
import { firstLine, gitEnv, runGit, type GitContext } from './exec.ts';

/** Absolute path of the clone's common git directory (where `hooks/` and the driver wrapper live). */
export async function gitCommonDir(ctx: GitContext): Promise<string> {
  return firstLine(await runGit(ctx, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
}

export interface DriverFiles {
  readonly ancestor: string;
  readonly current: string;
  readonly other: string;
  /** The path git would pass as `%P` */
  readonly path: string;
}

function quoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

/** The driver command line with git's placeholders replaced by quoted paths. */
export function driverCommand(driver: string, files: DriverFiles): string {
  const values = new Map([
    ['O', files.ancestor],
    ['A', files.current],
    ['B', files.other],
    ['P', files.path],
    ['L', '7'],
  ]);
  return driver.replaceAll(/%([OABPL])/g, (_, key: string) => quoted(getOr(values, key, '')));
}

/** Runs a driver command line in `cwd` the way git does (through `sh -c`); resolves with its exit code. */
export function runDriver(driver: string, files: DriverFiles, cwd: string): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn('/bin/sh', ['-c', driverCommand(driver, files)], { cwd, env: gitEnv(false), stdio: 'ignore' });
    child.on('error', () => resolve(127));
    child.on('close', (code) => resolve(code ?? 1));
  });
}
