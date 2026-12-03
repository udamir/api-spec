/**
 * The scenario's workspace (test/e2e/SCENARIO.md): a temporary root holding a fake home, a bare `origin.git`, working
 * clones and a `reports/` folder for `--report <fmt>=<file>` outputs, all driven through child processes in the
 * controlled environment.
 */
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { tempDir } from '../../support/tempDir.ts';
import { FIXTURES } from '../../support/tree.ts';
import { CommitClock, DEFAULT_LOCALE, childEnv, createHome, type Locale } from './env.ts';
import { GitRepo } from './git.ts';
import { Normalizer } from './golden.ts';
import { runAspec, type ProcessResult } from './process.ts';
import { readReport } from './report.ts';
import type { Report } from '../../../src/report/index.ts';

/** The shop contract and where the scenario commits it in the repository. */
export const SHOP_SOURCE = join(FIXTURES, 'shop/openapi.yaml');
export const SHOP_INPUT = 'test/fixtures/shop/openapi.yaml';

export interface AspecRun extends ProcessResult {
  /** The JSON report the run wrote (`json=<file>` among its `--report` targets), schema-checked */
  readonly report?: Report;
}

export interface AspecOptions {
  /** The clone to run in (default: `work`) */
  readonly in?: GitRepo;
  /**
   * Report targets as `fmt=<name>`: each file is written to `reports/<name>` (passed relative to the clone, so the
   * arguments stay the same in every run); a `json` target is read back into `report`.
   */
  readonly reports?: Readonly<Record<string, string>>;
}

export interface Workspace {
  readonly root: string;
  readonly locale: Locale;
  readonly env: NodeJS.ProcessEnv;
  readonly clock: CommitClock;
  readonly origin: GitRepo;
  /** The default clone */
  readonly work: GitRepo;
  readonly normalizer: Normalizer;
  /** A further clone of origin (one per task branch). */
  clone(name: string): Promise<GitRepo>;
  /** `aspec <args>` (the built CLI) in a clone. */
  aspec(args: readonly string[], options?: AspecOptions): Promise<AspecRun>;
  /** Absolute path of `reports/<name>`. */
  reportPath(name: string): string;
  /** Removes the root (also done when the creating test finishes). */
  remove(): Promise<void>;
}

function reportArgument(repo: GitRepo, reportsDir: string, reports: Readonly<Record<string, string>>): string {
  return Object.entries(reports)
    .map(([format, name]) => `${format}=${relative(repo.dir, join(reportsDir, name))}`)
    .join(',');
}

/**
 * Creates the root, the home with its git configuration, `origin.git` (bare) and the clone `work` of it. The clock is
 * shared by every repository of the workspace, so commit ids only depend on the order of the steps.
 */
export async function createWorkspace(locale: Locale = DEFAULT_LOCALE): Promise<Workspace> {
  const temp = await tempDir('aspec-e2e-');
  const root = temp.path;
  const home = await createHome(join(root, 'home'));
  const env = childEnv(home, locale);
  const clock = new CommitClock();
  const reportsDir = join(root, 'reports');
  await mkdir(reportsDir);
  const origin = new GitRepo(join(root, 'origin.git'), env, clock);
  await new GitRepo(root, env, clock).run(['init', '--quiet', '--bare', origin.dir]);
  const clone = async (name: string): Promise<GitRepo> => {
    await new GitRepo(root, env, clock).run(['clone', '--quiet', origin.dir, name], { ok: [] });
    return new GitRepo(join(root, name), env, clock);
  };
  const work = await clone('work');
  const normalizer = new Normalizer().path('root', root);
  const aspec = async (args: readonly string[], options: AspecOptions = {}): Promise<AspecRun> => {
    const repo = options.in ?? work;
    const reports = options.reports ?? {};
    for (const name of Object.values(reports)) await mkdir(dirname(join(reportsDir, name)), { recursive: true });
    const report = Object.keys(reports).length === 0 ? [] : ['--report', reportArgument(repo, reportsDir, reports)];
    const result = await runAspec([...args, ...report], { cwd: repo.dir, env });
    const json = reports['json'];
    return json === undefined ? result : { ...result, report: await readReport(join(reportsDir, json)) };
  };
  return {
    root,
    locale,
    env,
    clock,
    origin,
    work,
    normalizer,
    clone,
    aspec,
    reportPath: (name) => join(reportsDir, name),
    remove: () => temp.remove(),
  };
}

/** Copies the shop contract into a clone at `test/fixtures/shop/openapi.yaml`. */
export async function addShopContract(repo: GitRepo): Promise<void> {
  await mkdir(dirname(join(repo.dir, SHOP_INPUT)), { recursive: true });
  await copyFile(SHOP_SOURCE, join(repo.dir, SHOP_INPUT));
}

/** Every file of a clone outside `.git` (and outside `skip` folders), path → bytes, in code-point order of paths. */
export async function snapshotFiles(dir: string, skip: readonly string[] = []): Promise<Map<string, Buffer>> {
  const out = new Map<string, Buffer>();
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      const rel = relative(dir, path);
      if (entry.name === '.git' || skip.includes(rel)) continue;
      if (entry.isDirectory()) await walk(path);
      else out.set(rel, await readFile(path));
    }
  };
  await walk(dir);
  return new Map([...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
