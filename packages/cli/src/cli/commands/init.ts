/**
 * `aspec init [<input>]`: imports a contract into a versioned tree, or creates an empty tree, and sets up the
 * repository. Shared imports can reuse a catalog of flat entities. After a written import in a git clone, the merge
 * driver is installed in that clone unless `--no-git-setup`.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Command } from 'commander';
import {
  choice,
  initConditions,
  installGit,
  parseNameMap,
  parseOperationIds,
  runInit,
  type AspecCommand,
  type ExtractMode,
  type InitOptions,
} from '../../init/index.ts';
import type { SharingMode } from '../../layout/index.ts';
import { buildReport } from '../../report/index.ts';
import { AspecError, optional, type Json } from '../../util/index.ts';
import { isWorkTree, resolveReferenceDate } from '../../vcs/index.ts';
import { requireRootFolder } from '../root.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';

export interface InitFlags {
  readonly out?: string;
  readonly name?: string;
  readonly mode: string;
  readonly localTypes?: boolean;
  readonly infer?: boolean;
  readonly entityCatalog?: string;
  readonly inferDecisions?: string;
  readonly apiFolder?: string;
  readonly stripApiPathPrefix?: string;
  readonly refSiblings: string;
  readonly convert: boolean;
  readonly dialectCheck: string;
  readonly extractInline: string;
  readonly dropUnused?: boolean;
  readonly operationId: readonly string[];
  readonly nameMap: readonly string[];
  readonly allowRemote?: boolean;
  readonly asOf?: string;
  readonly codeowners?: string;
  readonly collapseGenerated?: boolean;
  readonly gitSetup: boolean;
  readonly dryRun?: boolean;
}

const MODES: readonly SharingMode[] = ['shared', 'isolated'];
const EXTRACT: readonly ExtractMode[] = ['off', 'objects', 'all'];

/** The command that starts this aspec (for the driver wrapper). */
export function currentCommand(argv: readonly string[] = process.argv): AspecCommand {
  return { runtime: process.execPath, script: resolve(argv[1] ?? 'aspec') };
}

/** Init options from the parsed flags. */
export function initOptions(env: CommandEnv, input: string | undefined, flags: InitFlags): InitOptions {
  const mode = choice(flags.mode, MODES, '--mode');
  const usesEntities = flags.infer === true || flags.entityCatalog !== undefined || flags.inferDecisions !== undefined;
  if (usesEntities && (mode !== 'shared' || input === undefined))
    throw new AspecError('config', {
      rule: 'IN-006',
      template: 'invalid-option',
      actual: 'Entity reuse requires a shared import with a contract input.',
    });
  return {
    cwd: env.cwd,
    out: resolve(env.cwd, flags.out ?? '.'),
    ...optional('input', input),
    ...optional('name', flags.name),
    mode,
    ...optional('entityCatalog', flags.entityCatalog),
    ...optional('inferDecisions', flags.inferDecisions),
    ...(flags.infer === true && { infer: true }),
    localTypes: flags.localTypes === true,
    ...optional('apiFolder', flags.apiFolder),
    ...optional('stripApiPathPrefix', flags.stripApiPathPrefix),
    refSiblings: choice(flags.refSiblings, ['drop', 'keep'], '--ref-siblings'),
    convert: flags.convert,
    dialectCheck: choice(flags.dialectCheck, ['strict', 'warn'], '--dialect-check'),
    extractInline: choice(flags.extractInline, EXTRACT, '--extract-inline'),
    dropUnused: flags.dropUnused === true,
    operationIds: parseOperationIds(flags.operationId),
    nameMap: parseNameMap(flags.nameMap),
    allowRemote: flags.allowRemote === true,
    ...optional('codeowners', flags.codeowners),
    collapseGenerated: flags.collapseGenerated === true,
    gitSetup: flags.gitSetup,
    dryRun: flags.dryRun === true,
  };
}

async function gitInstall(options: InitOptions, status: Json | undefined, command: AspecCommand): Promise<Json> {
  if (options.dryRun || !options.gitSetup || status !== 'committed') return 'skipped';
  if (!existsSync(options.out) || !(await isWorkTree({ cwd: options.out }))) return 'not-a-repository';
  return installGit({ cwd: options.out, command, hook: false });
}

/** The `init` command body. */
export async function initCommand(env: CommandEnv, options: InitOptions, asOf?: string): Promise<CommandResult> {
  const referenceDate = await resolveReferenceDate({
    git: { cwd: env.cwd },
    clock: env.clock,
    ...optional('asOf', asOf),
  });
  await requireRootFolder(options.out);
  const result = await runInit(options);
  const git = await gitInstall(options, result.data['status'], currentCommand());
  const report = buildReport({
    command: 'init',
    arguments: env.arguments,
    findings: result.findings,
    conditions: initConditions(result.findings),
    rules: env.rules,
    referenceDate,
    plan: result.plan,
    data: { ...result.data, git },
  });
  return { report };
}

function collect(value: string, previous: readonly string[]): string[] {
  return [...previous, value];
}

export function register(program: Command, ctx: CliContext): void {
  program
    .command('init')
    .argument('[input]', 'the OpenAPI 3.0 or 3.1 contract to import; without it, an empty tree')
    .description('create an aspec repository from a contract, once')
    .option('--out <dir>', 'repository root (default: the working directory)')
    .option('--name <api-name>', 'API name (default: info.title in kebab case)')
    .option('--mode <mode>', 'sharing mode: shared or isolated', 'shared')
    .option('--local-types', 'inline simple types reached by one endpoint')
    .option('--entity-catalog <file>', 'reuse versioned table entities in shared mode')
    .option('--infer', 'match compatible shared-mode payloads to their entities')
    .option('--infer-decisions <file>', 'map operation schema positions to entities')
    .option('--api-folder <path>', 'endpoint folder (default /api)')
    .option('--strip-api-path-prefix <prefix>', 'route prefix not mirrored as folders')
    .option('--ref-siblings <mode>', '3.0 input: validation siblings next to $ref, drop or keep', 'drop')
    .option('--no-convert', 'refuse input that is not OpenAPI 3.1')
    .option('--dialect-check <mode>', 'input version problems block (strict) or warn', 'warn')
    .option('--extract-inline <mode>', 'name large inline objects: off, objects or all', 'objects')
    .option('--drop-unused', 'drop unused non-schema components')
    .option('--operation-id <route=id>', 'operationId for a route ("GET /a/{id}=getA"); repeatable', collect, [])
    .option('--name-map <component=name>', 'new name of a component schema; repeatable', collect, [])
    .option('--allow-remote', 'allow remote references')
    .option('--as-of <date>', 'reference date (ISO 8601)')
    .option('--codeowners <owner>', 'owner for the code-owner entries')
    .option('--collapse-generated', 'mark generated files as generated for code-review tools')
    .option('--no-git-setup', 'skip .gitattributes, code owners and the per-clone driver installation')
    .option('--dry-run', 'run every step including the gates; write nothing')
    .action((input: string | undefined, flags: InitFlags) => {
      ctx.action('init', (env) => initCommand(env, initOptions(env, input, flags), flags.asOf));
    });
}
