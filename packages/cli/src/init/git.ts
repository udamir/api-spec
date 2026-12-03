/**
 * Per-clone git integration (AD §12.5): `aspec git install` writes the merge driver configuration (a POSIX wrapper in
 * the git directory that calls the aspec binary resolved at install time by absolute path and falls back to
 * `git merge-file`, so a file is never silently merged to one side), the inner driver for criss-cross merges,
 * `merge.directoryRenames` and `diff.algorithm`, optionally a pre-commit hook running `aspec check --staged` and, with
 * `--rerere`, `rerere.enabled` (git replays recorded conflict resolutions).
 * `aspec git doctor` verifies `.gitattributes` (IN-007), the configuration, and runs the driver on a fixture.
 * The absolute wrapper path lives only in git config (where it is needed); reports describe the driver by a stable text
 * (`<git-dir>/aspec/merge-driver.sh`, or `custom command` for a driver configured by hand), so no machine path reaches
 * a report (AD §16.4).
 */
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Layout } from '../layout/index.ts';
import type { Finding } from '../report/index.ts';
import { AspecError, type JsonObject } from '../util/index.ts';
import { configGet, configSet, gitCommonDir, isWorkTree, repoRoot, runDriver, type GitContext } from '../vcs/index.ts';
import { initFinding } from './findings.ts';
import { ATTRIBUTES_FILE, missingAttributes } from './setup.ts';

/** How to start this aspec: the runtime and the script, both absolute (resolved when installing). */
export interface AspecCommand {
  readonly runtime: string;
  readonly script: string;
}

export const WRAPPER = 'aspec/merge-driver.sh';
export const INNER_ENV = 'ASPEC_MERGE_INNER';
const HOOK_MARK = '# aspec pre-commit hook';
/** How reports name the clone's wrapper: its place in the git directory, never the absolute path. */
export const DRIVER_DESCRIPTION = `<git-dir>/${WRAPPER}`;
/** How reports name a driver command that does not run the clone's wrapper (configured by hand). */
export const CUSTOM_DRIVER = 'custom command';

function quoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

/** A driver command as reports show it: the clone's quoted wrapper path replaced by `DRIVER_DESCRIPTION`. */
export function describeDriver(driver: string, gitDir: string): string {
  const wrapper = quoted(join(gitDir, WRAPPER));
  return driver.includes(wrapper) ? driver.replaceAll(wrapper, DRIVER_DESCRIPTION) : CUSTOM_DRIVER;
}

/** The driver wrapper: run aspec merge-file, or `git merge-file` when aspec is gone. */
export function wrapperScript(command: AspecCommand): string {
  return [
    '#!/bin/sh',
    '# aspec merge driver, written by aspec git install. Arguments: %O %A %B %P.',
    `# ${INNER_ENV}=1 (the recursive inner driver) merges a virtual ancestor: merge-file --inner, no markers.`,
    `ASPEC_RUNTIME=${quoted(command.runtime)}`,
    `ASPEC_SCRIPT=${quoted(command.script)}`,
    'ASPEC_INNER=',
    `if [ "\${${INNER_ENV}:-}" = 1 ]; then ASPEC_INNER=--inner; fi`,
    'if [ -x "$ASPEC_RUNTIME" ] && [ -f "$ASPEC_SCRIPT" ]; then',
    '  exec "$ASPEC_RUNTIME" "$ASPEC_SCRIPT" merge-file "$1" "$2" "$3" "$4" $ASPEC_INNER',
    'fi',
    'exec git merge-file -L ours -L base -L theirs "$2" "$1" "$3"',
    '',
  ].join('\n');
}

/** The pre-commit hook: `aspec check --staged`. */
export function hookScript(command: AspecCommand): string {
  return ['#!/bin/sh', HOOK_MARK, `exec ${quoted(command.runtime)} ${quoted(command.script)} check --staged`, ''].join(
    '\n',
  );
}

export interface InstallOptions {
  readonly cwd: string;
  readonly command: AspecCommand;
  readonly hook: boolean;
  /** `--rerere`: git records conflict resolutions and replays them (`rerere.enabled`) */
  readonly rerere?: boolean;
}

async function requireRepository(ctx: GitContext): Promise<void> {
  if (!(await isWorkTree(ctx))) throw new AspecError('missing', { rule: 'RT-002', template: 'not-a-repository' });
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/** The hook's text, `undefined` when there is none, `null` when one exists but cannot be read. */
async function existingHook(path: string): Promise<string | null | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    return isMissing(error) ? undefined : null;
  }
}

/** Writes the hook unless another one is there: a hook aspec did not write, or cannot read, is kept. */
async function installHook(gitDir: string, command: AspecCommand): Promise<string> {
  const path = join(gitDir, 'hooks', 'pre-commit');
  const existing = await existingHook(path);
  if (existing === null) return 'kept-unreadable';
  if (existing !== undefined && !existing.includes(HOOK_MARK)) return 'kept-existing';
  await mkdir(join(gitDir, 'hooks'), { recursive: true });
  await writeFile(path, hookScript(command));
  await chmod(path, 0o755);
  return 'installed';
}

/** Installs the driver configuration in the clone at `cwd`. */
export async function installGit(options: InstallOptions): Promise<JsonObject> {
  const ctx: GitContext = { cwd: options.cwd };
  await requireRepository(ctx);
  const gitDir = await gitCommonDir(ctx);
  const wrapper = join(gitDir, WRAPPER);
  await mkdir(join(gitDir, 'aspec'), { recursive: true });
  await writeFile(wrapper, wrapperScript(options.command));
  await chmod(wrapper, 0o755);
  const driver = `${quoted(wrapper)} %O %A %B %P`;
  const settings: readonly (readonly [string, string])[] = [
    ['merge.aspec.name', 'aspec semantic merge'],
    ['merge.aspec.driver', driver],
    ['merge.aspec.recursive', 'aspec-inner'],
    ['merge.aspec-inner.name', 'aspec semantic merge of a virtual ancestor'],
    ['merge.aspec-inner.driver', `${INNER_ENV}=1 ${driver}`],
    ['merge.directoryRenames', 'true'],
    ['diff.algorithm', 'histogram'],
  ];
  for (const [key, value] of settings) await configSet(ctx, key, value);
  const hook = options.hook ? await installHook(gitDir, options.command) : 'not-requested';
  if (options.rerere === true) await configSet(ctx, 'rerere.enabled', 'true');
  const shown = settings.map(([key, value]) => [key, value.replaceAll(quoted(wrapper), DRIVER_DESCRIPTION)] as const);
  const rerere = options.rerere === true ? { rerere: 'enabled' } : {};
  return { wrapper: WRAPPER, config: Object.fromEntries(shown), hook, ...rerere };
}

export interface DoctorResult {
  readonly findings: readonly Finding[];
  readonly data: JsonObject;
}

/**
 * The three-way fixture of the driver test. Keys are in canonical (code-point) order, so the semantic merge of
 * `aspec merge-file` (which writes canonical YAML) and the `git merge-file` fallback give the same text.
 */
const FIXTURE = {
  ancestor: 'a: 1\nk1: 0\nk2: 0\nz: 1\n',
  current: 'a: 2\nk1: 0\nk2: 0\nz: 1\n',
  other: 'a: 1\nk1: 0\nk2: 0\nz: 2\n',
  merged: 'a: 2\nk1: 0\nk2: 0\nz: 2\n',
};

/** Runs a driver command on the fixture; `merged` when it exits 0 with the expected result. */
export async function driverTest(driver: string): Promise<'merged' | 'failed'> {
  const dir = await mkdtemp(join(tmpdir(), 'aspec-doctor-'));
  try {
    const files = {
      ancestor: join(dir, 'O'),
      current: join(dir, 'A'),
      other: join(dir, 'B'),
      path: 'schemas/Doctor.yaml',
    };
    await writeFile(files.ancestor, FIXTURE.ancestor);
    await writeFile(files.current, FIXTURE.current);
    await writeFile(files.other, FIXTURE.other);
    const code = await runDriver(driver, files, dir);
    const result = await readFile(files.current, 'utf8');
    return code === 0 && result === FIXTURE.merged ? 'merged' : 'failed';
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function doctorFindings(missing: readonly string[], driver: string | undefined, test: string): Finding[] {
  const findings: Finding[] = [];
  if (missing.length > 0)
    findings.push(initFinding('IN-007', { template: 'attributes', file: ATTRIBUTES_FILE, actual: [...missing] }));
  if (driver === undefined) findings.push(initFinding('IN-007', { template: 'driver-missing' }));
  else if (test === 'failed') findings.push(initFinding('IN-007', { template: 'driver-failed', actual: driver }));
  return findings;
}

async function settingsOf(ctx: GitContext): Promise<JsonObject> {
  const keys = {
    directoryRenames: 'merge.directoryRenames',
    diffAlgorithm: 'diff.algorithm',
    recursive: 'merge.aspec.recursive',
  };
  const entries = await Promise.all(
    Object.entries(keys).map(async ([name, key]) => [name, (await configGet(ctx, key)) ?? null] as const),
  );
  return Object.fromEntries(entries);
}

/** Verifies the setup of the clone at `cwd`; the tree layout is read at the repository root. */
export async function doctorGit(cwd: string, layoutOf: (root: string) => Promise<Layout>): Promise<DoctorResult> {
  const ctx: GitContext = { cwd };
  await requireRepository(ctx);
  const root = await repoRoot(ctx);
  const attributes = await readFile(join(root, ATTRIBUTES_FILE), 'utf8').catch(() => undefined);
  const missing = missingAttributes(attributes, await layoutOf(root));
  const driver = await configGet(ctx, 'merge.aspec.driver');
  const test = driver === undefined ? 'skipped' : await driverTest(driver);
  const shown = driver === undefined ? undefined : describeDriver(driver, await gitCommonDir(ctx));
  return {
    findings: doctorFindings(missing, shown, test),
    data: {
      attributes: missing.length === 0 ? 'ok' : 'missing',
      driver: shown ?? null,
      test,
      settings: await settingsOf(ctx),
    },
  };
}
