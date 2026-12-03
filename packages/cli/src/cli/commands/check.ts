/**
 * `aspec check` (AD §11.1–11.3, §13.3): loads the tree from the working tree (or the index with `--staged`), runs the
 * check stages, applies the manifest's lint policy at the reference date, narrows to the changed-file scope and
 * renders the validation report. Filters (`--file`, `--endpoint`, `--level`, `--max-findings`) narrow the report,
 * never the verdict; `--strict` makes warnings blocking. `runCheckCommand` is shared with `aspec fix`.
 */
import type { Command } from 'commander';
import { compositionFindings } from '../../bundle/index.ts';
import {
  DEFAULT_STAGES,
  NO_CACHE,
  PARSED_TREE,
  RESOLVED_REFERENCES,
  fileCheckCache,
  runCheck,
  withStages,
  type CheckResult,
  type Stage,
} from '../../lint/index.ts';
import {
  MANIFEST_FILE,
  INVENTORY_FILE,
  MIGRATIONS_FOLDER,
  loadTree,
  parseManifest,
  treeFolderOf,
  type Layout,
  type Manifest,
  type Tree,
} from '../../layout/index.ts';
import { migrationStages, parseInventory, parseMigration, tagFindings } from '../../migrate/index.ts';
import {
  CORE_REGISTRY,
  buildReport,
  createFinding,
  type CoverageEntry,
  type Finding,
  type Level,
  type ReferenceDate,
  type Report,
  type ReportFilter,
  type RuleRegistry,
} from '../../report/index.ts';
import { FsStore, GitIndexStore, GitTreeStore, digestFiles, gitBlobId, type FileStore } from '../../store/index.ts';
import { AspecError, optional, sha256, sortCodePoint, type Json, type JsonObject } from '../../util/index.ts';
import { checkRevision, resolveReferenceDate, revParse, tracksAny, type GitContext } from '../../vcs/index.ts';
import type { CliContext, CommandEnv, CommandResult } from '../context.ts';

export interface CheckFlags {
  readonly strict?: boolean;
  readonly rules?: readonly string[];
  readonly changedSince?: string;
  readonly staged?: boolean;
  readonly asOf?: string;
  readonly target?: string;
  readonly file?: readonly string[];
  readonly endpoint?: readonly string[];
  readonly level?: readonly string[];
  readonly maxFindings?: string;
  readonly verifyHistory?: boolean;
  /** `false` with `--no-cache`: every result is computed, nothing is read from or written to `.aspec/cache` */
  readonly cache?: boolean;
}

const LEVELS: readonly Level[] = ['E', 'N', 'W', 'I'];

function refuse(template: string, actual: Json): never {
  throw new AspecError('config', { rule: 'IN-006', template, actual });
}

/** The rule ids `--rules` selects; `undefined` for all. Unknown selectors are IN-006. */
export function selectRules(
  rules: RuleRegistry,
  selectors: readonly string[] | undefined,
): ReadonlySet<string> | undefined {
  if (selectors === undefined || selectors.length === 0) return undefined;
  const ids = selectors.flatMap((selector) => {
    const found = rules.select(selector);
    return found.length === 0 ? refuse('unknown-rule', selector) : found.map((rule) => rule.id);
  });
  return new Set(ids);
}

/**
 * Whether the check caches in `.aspec/` may be read: not when git tracks anything there (an entry committed with a
 * merge request could hide findings from CI). Outside a repository nothing is tracked.
 */
async function trustedCache(git: GitContext): Promise<boolean> {
  return tracksAny(git, '.aspec').then(
    (tracked) => !tracked,
    () => true,
  );
}

function isLevel(value: string): value is Level {
  return LEVELS.some((level) => level === value);
}

/** The report filter of the flags; invalid levels or counts are IN-006. */
export function reportFilter(flags: CheckFlags): ReportFilter {
  const levels = (flags.level ?? []).map((level) => (isLevel(level) ? level : refuse('invalid-option', level)));
  const max = flags.maxFindings === undefined ? undefined : Number(flags.maxFindings);
  if (max !== undefined && (!Number.isSafeInteger(max) || max < 0)) refuse('invalid-option', String(flags.maxFindings));
  return {
    ...optional('files', flags.file),
    ...optional('endpoints', flags.endpoint),
    ...(levels.length === 0 ? {} : { levels }),
    ...optional('maxFindings', max),
  };
}

function checkConflicts(flags: CheckFlags): void {
  if (flags.changedSince !== undefined && flags.staged === true)
    refuse('conflicting-options', ['--changed-since', '--staged']);
  if (flags.asOf !== undefined && flags.target !== undefined) refuse('conflicting-options', ['--as-of', '--target']);
}

/** Whether a path is read by check: tree folders, migrations, the inventory and the manifest. */
function isChecked(path: string, layout: Layout): boolean {
  return (
    treeFolderOf(path, layout) !== undefined ||
    path.startsWith(`${MIGRATIONS_FOLDER}/`) ||
    path === INVENTORY_FILE ||
    path === MANIFEST_FILE
  );
}

/** Paths whose content differs between the checked store and the base commit (added, deleted, modified). */
async function changedPaths(store: FileStore, base: GitTreeStore, layout: Layout): Promise<ReadonlySet<string>> {
  const paths = new Set([...(await store.list()), ...(await base.list())].filter((path) => isChecked(path, layout)));
  const changed = new Set<string>();
  for (const path of paths) {
    const bytes = await store.read(path);
    if ((bytes === undefined ? undefined : gitBlobId(bytes)) !== base.blobId(path)) changed.add(path);
  }
  return changed;
}

interface Sources {
  readonly store: FileStore;
  readonly git: GitContext;
  /** The commit the changed-file scope compares with, when there is one */
  readonly base?: string;
  /** Every checked path is changed (staged on an unborn branch) */
  readonly allChanged?: boolean;
  close(): Promise<void>;
}

async function openSources(cwd: string, flags: CheckFlags): Promise<Sources> {
  const git: GitContext = { cwd };
  if (flags.staged !== true) {
    const base = flags.changedSince === undefined ? undefined : checkRevision(flags.changedSince);
    return { store: new FsStore(cwd), git, ...optional('base', base), close: () => Promise.resolve() };
  }
  const index = await GitIndexStore.open(git);
  const head = await revParse(git, 'HEAD', 'commit');
  return {
    store: index,
    git,
    ...(head === undefined ? { allChanged: true } : { base: head }),
    close: () => index.close(),
  };
}

async function scopeOf(sources: Sources, layout: Layout): Promise<ReadonlySet<string> | undefined> {
  if (sources.allChanged === true)
    return new Set((await sources.store.list()).filter((path) => isChecked(path, layout)));
  if (sources.base === undefined) return undefined;
  const base = await GitTreeStore.open(sources.git, sources.base);
  try {
    return await changedPaths(sources.store, base, layout);
  } finally {
    await base.close();
  }
}

async function migrationFindings(store: FileStore, manifest: Manifest): Promise<Finding[]> {
  const paths = (await store.list(MIGRATIONS_FOLDER)).filter((path) => path.endsWith('.yaml'));
  const findings: Finding[] = [];
  for (const file of paths) {
    const bytes = await store.read(file);
    /* v8 ignore next -- a listed file is readable */
    if (bytes === undefined) continue;
    const parsed = parseMigration(bytes, { file });
    findings.push(...parsed.findings);
    if (parsed.migration !== undefined)
      findings.push(...tagFindings(parsed.migration, { tagPattern: manifest.change.tagPattern, file }));
  }
  const inventory = await store.read(INVENTORY_FILE);
  return inventory === undefined ? findings : [...findings, ...parseInventory(inventory).findings];
}

/** Migration files against their schema (RV-013), tag rules (RV-004) and the inventory form (RV-005). */
export const MIGRATION_FILES_CHECK: Stage = {
  id: 'migration-files',
  rules: ['RV-004', 'RV-005', 'RV-013'],
  needs: [],
  mandatory: true,
  run: async (ctx) => ({ findings: await migrationFindings(ctx.store, ctx.manifest) }),
};

/**
 * Composition analysis (AD §11.2 step 6, BD-001..BD-003): the render bundle's allOf and projection merge, in memory,
 * through the bundle module (`lint` sits beside `bundle`, so the CLI plugs it into the lint slot). Mandatory: a tree
 * whose composition cannot be analyzed would fail `bundle` (AD §11.2 step 6), so an internal failure here makes the
 * analysis incomplete (exit 6), never a pass (performance-002).
 */
export const COMPOSITION_CHECK: Stage = {
  id: 'composition',
  rules: ['BD-001', 'BD-002', 'BD-003'],
  needs: [PARSED_TREE, RESOLVED_REFERENCES],
  mandatory: true,
  run: (ctx) => ({ findings: compositionFindings(ctx.tree, ctx.manifest.bundle.stripExtensions) }),
};

/** The stages `check` runs: the lint defaults with the migration format and composition stages plugged in. */
export const CHECK_STAGES: readonly Stage[] = withStages(DEFAULT_STAGES, [MIGRATION_FILES_CHECK, COMPOSITION_CHECK]);

export interface CheckRun {
  readonly findings: readonly Finding[];
  readonly tree?: Tree;
  readonly result?: CheckResult;
  readonly referenceDate?: ReferenceDate;
  readonly manifestDigest?: string;
  readonly sourceDigest?: string;
  readonly changed?: ReadonlySet<string>;
}

async function readManifestOf(
  store: FileStore,
): Promise<{ manifest?: Manifest; findings: readonly Finding[]; digest?: string }> {
  const bytes = await store.read(MANIFEST_FILE);
  if (bytes === undefined)
    return {
      findings: [createFinding(CORE_REGISTRY.require('RT-002'), { template: 'file-missing', file: MANIFEST_FILE })],
    };
  const parsed = parseManifest(bytes);
  return { ...optional('manifest', parsed.manifest), findings: parsed.findings, digest: sha256(bytes) };
}

async function checkSources(env: CommandEnv, flags: CheckFlags, sources: Sources): Promise<CheckRun> {
  const read = await readManifestOf(sources.store);
  if (read.manifest === undefined) return { findings: read.findings, ...optional('manifestDigest', read.digest) };
  const { manifest } = read;
  const layout = { apiFolder: manifest.apiFolder, stripApiPathPrefix: manifest.stripApiPathPrefix };
  const tree = await loadTree(sources.store, { layout });
  const asOf = { ...optional('asOf', flags.asOf), ...optional('target', flags.target) };
  const referenceDate = await resolveReferenceDate({ git: sources.git, clock: env.clock, ...asOf });
  const changed = await scopeOf(sources, layout);
  const result = await runCheck({
    tree,
    manifest,
    store: sources.store,
    referenceDate: referenceDate.date,
    stages: withStages(
      CHECK_STAGES,
      migrationStages({
        git: sources.git,
        ...optional('target', flags.target),
        ...optional('verifyHistory', flags.verifyHistory),
        ...optional('cache', flags.cache),
      }),
    ),
    rules: env.rules,
    ...optional('selected', selectRules(env.rules, flags.rules)),
    ...optional('changed', changed),
    cache: flags.cache === false || !(await trustedCache(sources.git)) ? NO_CACHE : fileCheckCache(env.cwd),
  });
  const findings = [...read.findings, ...result.policyFindings, ...result.findings];
  const sourceDigest = digestFiles(tree.files.values());
  return {
    findings,
    tree,
    result,
    referenceDate,
    sourceDigest,
    ...optional('manifestDigest', read.digest),
    ...optional('changed', changed),
  };
}

/** Runs the check pipeline for a command (`check`, `fix`). Option errors throw IN-006 before anything is read. */
export async function runCheckCommand(env: CommandEnv, flags: CheckFlags): Promise<CheckRun> {
  checkConflicts(flags);
  selectRules(env.rules, flags.rules);
  reportFilter(flags);
  const sources = await openSources(env.cwd, flags);
  try {
    return await checkSources(env, flags, sources);
  } finally {
    await sources.close();
  }
}

/** The check pipeline on a given store (the staged tree `prepare` validates), without a changed-file scope. */
export async function checkStore(env: CommandEnv, flags: CheckFlags, store: FileStore): Promise<CheckRun> {
  const sources: Sources = { store, git: { cwd: env.cwd }, close: () => Promise.resolve() };
  try {
    return await checkSources(env, flags, sources);
  } finally {
    await sources.close();
  }
}

function stageData(result: CheckResult | undefined): Json {
  return (result?.stages ?? []).map((stage) => ({
    id: stage.id,
    state: stage.state,
    rules: [...stage.rules],
    findings: stage.findings,
  }));
}

/** The data member of a check report: stages, policy and scope counts. */
export function checkData(run: CheckRun): JsonObject {
  return {
    stages: stageData(run.result),
    suppressed: run.result?.suppressed ?? 0,
    outOfScope: run.result?.outOfScope ?? 0,
    ...(run.changed === undefined ? {} : { changed: sortCodePoint(run.changed) }),
  };
}

/** The coverage entries of a check run's stages. */
export function stageCoverage(result: CheckResult | undefined, prefix = ''): CoverageEntry[] {
  return (result?.stages ?? []).map((stage) => ({
    stage: `${prefix}${stage.id}`,
    state: stage.state,
    mandatory: stage.mandatory,
    ...optional('reason', stage.reason),
  }));
}

/** What the check stage of `bundle` hands back: the findings that may stop it and the coverage of every stage. */
export interface TreeCheck {
  readonly findings: readonly Finding[];
  readonly coverage: readonly CoverageEntry[];
}

/**
 * `bundle`'s check stage (AD §14.2 step 1): the full `check` of the loaded tree (no filters, no changed-file scope) at
 * the reference date, recorded-change verification (RV-016) and the migration rules included. Coverage stage ids are
 * prefixed `check/`. `stages` defaults to `CHECK_STAGES` with the apply engine's `migrationStages`.
 */
export async function checkLoadedTree(
  env: CommandEnv,
  loaded: { readonly tree: Tree; readonly manifest: Manifest; readonly store: FileStore },
  given?: readonly Stage[],
): Promise<TreeCheck> {
  const git = { cwd: env.cwd };
  const stages = given ?? withStages(CHECK_STAGES, migrationStages({ git }));
  const referenceDate = await resolveReferenceDate({ git, clock: env.clock });
  const { tree, manifest, store } = loaded;
  const cache = (await trustedCache(git)) ? fileCheckCache(env.cwd) : NO_CACHE;
  const date = referenceDate.date;
  const result = await runCheck({ tree, manifest, store, referenceDate: date, stages, rules: env.rules, cache });
  return { findings: [...result.policyFindings, ...result.findings], coverage: stageCoverage(result, 'check/') };
}

/** The report envelope of a check run. */
export function checkReport(
  env: CommandEnv,
  run: CheckRun,
  input: { command: string; flags: CheckFlags; data: Json },
): Report {
  const coverage = stageCoverage(run.result);
  return buildReport({
    command: input.command,
    arguments: env.arguments,
    findings: run.findings,
    coverage,
    strict: input.flags.strict === true,
    filter: reportFilter(input.flags),
    data: input.data,
    rules: env.rules,
    ...optional('referenceDate', run.referenceDate),
    ...optional('manifestDigest', run.manifestDigest),
    ...optional('sourceDigest', run.sourceDigest),
  });
}

/** The `check` command body. */
export async function checkCommand(env: CommandEnv, flags: CheckFlags): Promise<CommandResult> {
  const run = await runCheckCommand(env, flags);
  return { report: checkReport(env, run, { command: 'check', flags, data: checkData(run) }) };
}

/** Collects a repeatable, comma-separated option. */
export function collect(value: string, previous: readonly string[] = []): readonly string[] {
  return [
    ...previous,
    ...value
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part !== ''),
  ];
}

/** The scope, date and filter options `check` and `fix` share. */
export function addCheckOptions(command: Command): Command {
  return command
    .option('--strict', 'warnings are blocking too')
    .option('--rules <sel,...>', 'check only these rules (id, family or family wildcard)', collect)
    .option('--changed-since <ref>', 'report findings in files changed since the commit (or reaching them)')
    .option('--staged', 'check the index (what the next commit holds) and report the staged changes')
    .option('--as-of <date>', 'reference date for lint exceptions (ISO 8601)')
    .option('--target <ref>', 'reference date: the later of HEAD and the target commit')
    .option('--verify-history', 'replay every inventory migration from the init commit (RV-017)')
    .option('--file <glob>', 'report findings in matching files only (repeatable)', collect)
    .option('--endpoint <id>', 'report findings of this endpoint only: operationId or route (repeatable)', collect)
    .option('--level <levels>', 'report findings of these levels only (E,N,W,I)', collect)
    .option('--max-findings <n>', 'report at most n findings (root causes first)')
    .option('--no-cache', 'compute every result: neither read nor write .aspec/cache (the report is the same)');
}

export function register(program: Command, ctx: CliContext): void {
  const command = addCheckOptions(
    program.command('check').description('validate the tree: parse, references, sharing, schemas, names, lint engine'),
  );
  command.action((flags: CheckFlags) => {
    ctx.action('check', (env) => checkCommand(env, flags));
  });
}
