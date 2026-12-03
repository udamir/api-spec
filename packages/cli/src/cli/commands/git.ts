/**
 * `aspec git install [--hook]` and `aspec git doctor` (AD §12.5): the per-clone merge driver setup and its check.
 * The layout of the tree (for the `.gitattributes` lines) comes from the manifest when there is one.
 */
import type { Command } from 'commander';
import { doctorGit, installGit } from '../../init/index.ts';
import { DEFAULT_LAYOUT, MANIFEST_FILE, readManifest, type Layout } from '../../layout/index.ts';
import { buildReport } from '../../report/index.ts';
import { FsStore } from '../../store/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';
import { currentCommand } from './init.ts';

/** The layout of the tree at `root` (the default without a valid manifest). */
export async function layoutAt(root: string): Promise<Layout> {
  const store = new FsStore(root);
  if ((await store.read(MANIFEST_FILE)) === undefined) return DEFAULT_LAYOUT;
  const { manifest } = await readManifest(store);
  if (manifest === undefined) return DEFAULT_LAYOUT;
  return { apiFolder: manifest.apiFolder, stripApiPathPrefix: manifest.stripApiPathPrefix };
}

/** The `git install` command body. */
export async function gitInstallCommand(
  env: CommandEnv,
  flags: { readonly hook: boolean; readonly rerere: boolean },
): Promise<CommandResult> {
  const data = await installGit({ cwd: env.cwd, command: currentCommand(), ...flags });
  return { report: buildReport({ command: 'git install', arguments: env.arguments, rules: env.rules, data }) };
}

/** The `git doctor` command body. */
export async function gitDoctorCommand(env: CommandEnv): Promise<CommandResult> {
  const result = await doctorGit(env.cwd, async (root) => layoutAt(root));
  const report = buildReport({
    command: 'git doctor',
    arguments: env.arguments,
    rules: env.rules,
    findings: result.findings,
    data: result.data,
  });
  return { report };
}

export function register(program: Command, ctx: CliContext): void {
  const git = program.command('git').description('per-clone git integration of the aspec merge driver');
  git
    .command('install')
    .description('configure the merge driver in this clone')
    .option('--hook', 'install a pre-commit hook running aspec check --staged')
    .option('--rerere', 'let git record and replay conflict resolutions (rerere.enabled)')
    .action((flags: { readonly hook?: boolean; readonly rerere?: boolean }) => {
      const options = { hook: flags.hook === true, rerere: flags.rerere === true };
      ctx.action('git install', (env) => gitInstallCommand(env, options));
    });
  git
    .command('doctor')
    .description('verify .gitattributes and the driver, and run the driver on a fixture')
    .action(() => {
      ctx.action('git doctor', (env) => gitDoctorCommand(env));
    });
}
