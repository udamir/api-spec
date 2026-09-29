/**
 * POC-H1 git sandbox builder (DD §7.6, POC tasks §1.3).
 *
 * Declarative scenarios: a base file map, branches as sequences of commits (file maps, `null` deletes, renames),
 * then git operations (merge, rebase with the merge or apply backend, cherry-pick, revert, criss-cross
 * construction, merge --abort, …) in a fresh temporary repository. Helpers install the apicli driver and inspect the
 * working tree, the index (`git ls-files -s`) and the merge state.
 *
 * Git runs with an isolated configuration (no system or global config, fixed identities and dates) so that
 * scenarios are reproducible on every platform.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { parse as parseYamlText } from 'yaml';
import { gitInstall, type InstallOptions, type InstallResult } from '../../src/vcs/install.ts';
import { readState, type MergeState } from '../../src/merge/state.ts';

export type FileMap = Record<string, string | null>;

export interface ScenarioCommit { message?: string; files?: FileMap; renames?: [string, string][] }
export interface ScenarioBranch { name: string; from?: string; commits: ScenarioCommit[] }

export type ScenarioOp =
  | { op: 'checkout'; branch: string }
  | { op: 'merge'; branch: string | string[]; noCommit?: boolean; noFf?: boolean; strategyOption?: string }
  | { op: 'rebase'; onto: string; backend?: 'merge' | 'apply'; branch?: string }
  | { op: 'rebase-continue' } | { op: 'rebase-abort' } | { op: 'rebase-skip' }
  | { op: 'cherry-pick'; commit: string } | { op: 'cherry-pick-abort' }
  | { op: 'revert'; commit: string } | { op: 'revert-abort' }
  | { op: 'merge-abort' }
  | { op: 'crisscross'; a: string; b: string; strategy?: string }
  | { op: 'commit'; branch?: string; message?: string; files?: FileMap; renames?: [string, string][] }
  | { op: 'add'; paths?: string[] }
  | { op: 'install'; options?: InstallOptions };

export interface Scenario {
  name?: string;
  /** files of the initial commit on `main` */
  files?: FileMap;
  /** install the driver before creating branches (so criss-cross construction also uses it) */
  install?: boolean | InstallOptions;
  branches?: ScenarioBranch[];
  ops?: ScenarioOp[];
}

export interface OpResult { op: ScenarioOp; code: number; stdout: string; stderr: string }
export interface StageEntry { mode: string; sha: string; stage: number; path: string }

let clock = 0;

export class GitSandbox {
  readonly dir: string;
  readonly home: string;
  env: NodeJS.ProcessEnv;
  results: OpResult[] = [];
  readonly shas = new Map<string, string>();

  private constructor(root: string, extraEnv: NodeJS.ProcessEnv = {}) {
    this.dir = join(root, 'repo');
    this.home = join(root, 'home');
    mkdirSync(this.dir, { recursive: true });
    mkdirSync(this.home, { recursive: true });
    this.env = { ...process.env, ...sandboxEnv(this.home), ...extraEnv };
  }

  /** Create an empty repository with branch `main` and an initial commit of `files`. */
  static create(files: FileMap = {}, extraEnv: NodeJS.ProcessEnv = {}): GitSandbox {
    const s = new GitSandbox(mkdtempSync(join(tmpdir(), 'apicli-sandbox-')), extraEnv);
    s.git(['init', '-q', '-b', 'main', '.']);
    s.git(['config', 'core.autocrlf', 'false']);
    s.git(['config', 'merge.conflictStyle', 'merge']);
    s.write({ '.gitkeep': '', ...files });
    s.git(['add', '-A']);
    s.commitRaw('base');
    s.shas.set('base', s.head());
    return s;
  }

  /** Build a repository from a declarative scenario and run its operations. */
  static async fromScenario(sc: Scenario, extraEnv: NodeJS.ProcessEnv = {}): Promise<GitSandbox> {
    const s = GitSandbox.create(sc.files ?? {}, extraEnv);
    if (sc.install) await s.install(sc.install === true ? {} : sc.install);
    for (const b of sc.branches ?? []) s.branch(b.name, b.from ?? 'main', b.commits);
    s.checkout('main');
    for (const op of sc.ops ?? []) await s.run(op);
    return s;
  }

  /** Parse a `scenario.yaml` text and build it. */
  static async fromYaml(text: string, extraEnv: NodeJS.ProcessEnv = {}): Promise<GitSandbox> {
    return GitSandbox.fromScenario(parseYamlText(text) as Scenario, extraEnv);
  }

  git(args: string[], opts: { allowFail?: boolean; input?: string; env?: NodeJS.ProcessEnv } = {}): { code: number; stdout: string; stderr: string } {
    const r = spawnSync('git', args, { cwd: this.dir, env: { ...this.env, ...opts.env }, encoding: 'utf8', input: opts.input, maxBuffer: 256 * 1024 * 1024 });
    const out = { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
    if (out.code !== 0 && !opts.allowFail) throw new Error(`git ${args.join(' ')} failed (${out.code}): ${out.stderr}${out.stdout}`);
    return out;
  }

  head(ref = 'HEAD'): string { return this.git(['rev-parse', ref]).stdout.trim(); }
  path(p: string): string { return join(this.dir, p); }
  exists(p: string): boolean { return existsSync(this.path(p)); }
  read(p: string): string { return readFileSync(this.path(p), 'utf8'); }
  gitDir(): string { return join(this.dir, '.git'); }

  write(files: FileMap): void {
    for (const [p, c] of Object.entries(files)) {
      const f = this.path(p);
      if (c === null) { rmSync(f, { force: true }); continue; }
      mkdirSync(dirname(f), { recursive: true });
      writeFileSync(f, c);
    }
  }

  private commitRaw(message: string): string {
    clock++;
    const date = `2026-01-01T00:00:00Z`.replace('00:00:00', `${String(Math.floor(clock / 3600) % 24).padStart(2, '0')}:${String(Math.floor(clock / 60) % 60).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`);
    this.git(['commit', '-q', '--allow-empty', '-m', message], { env: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    return this.head();
  }

  /** Commit files (null deletes) and renames on the current branch. */
  commit(c: ScenarioCommit): string {
    for (const [from, to] of c.renames ?? []) {
      mkdirSync(dirname(this.path(to)), { recursive: true });
      renameSync(this.path(from), this.path(to));
    }
    this.write(c.files ?? {});
    this.git(['add', '-A']);
    return this.commitRaw(c.message ?? 'change');
  }

  branch(name: string, from: string, commits: ScenarioCommit[] = []): string {
    this.git(['checkout', '-q', '-b', name, from]);
    commits.forEach((c, k) => this.shas.set(`${name}~${commits.length - 1 - k}`, this.commit(c)));
    this.shas.set(name, this.head());
    return this.head();
  }

  checkout(ref: string): void { this.git(['checkout', '-q', ref]); }

  async install(o: InstallOptions = {}): Promise<InstallResult> {
    return withEnv(this.env, () => gitInstall(this.dir, o));
  }

  /** Run one scenario operation; merges that stop with conflicts are recorded, not thrown. */
  async run(op: ScenarioOp): Promise<OpResult> {
    let r: { code: number; stdout: string; stderr: string };
    const f = { allowFail: true };
    switch (op.op) {
      case 'checkout': r = this.git(['checkout', '-q', op.branch], f); break;
      case 'merge': {
        const args = ['merge', '--no-edit'];
        if (op.noCommit) args.push('--no-commit');
        if (op.noFf) args.push('--no-ff');
        if (op.strategyOption) args.push('-X', op.strategyOption);
        r = this.git([...args, ...(Array.isArray(op.branch) ? op.branch : [op.branch])], f);
        break;
      }
      case 'rebase': {
        if (op.branch) this.checkout(op.branch);
        r = this.git(['rebase', op.backend === 'apply' ? '--apply' : '--merge', op.onto], f);
        break;
      }
      case 'rebase-continue': r = this.git(['-c', 'core.editor=true', 'rebase', '--continue'], { ...f, env: { GIT_EDITOR: 'true' } }); break;
      case 'rebase-abort': r = this.git(['rebase', '--abort'], f); break;
      case 'rebase-skip': r = this.git(['rebase', '--skip'], f); break;
      case 'cherry-pick': r = this.git(['cherry-pick', this.shas.get(op.commit) ?? op.commit], f); break;
      case 'cherry-pick-abort': r = this.git(['cherry-pick', '--abort'], f); break;
      case 'revert': r = this.git(['revert', '--no-edit', this.shas.get(op.commit) ?? op.commit], f); break;
      case 'revert-abort': r = this.git(['revert', '--abort'], f); break;
      case 'merge-abort': r = this.git(['merge', '--abort'], f); break;
      case 'crisscross': r = this.crissCross(op.a, op.b, op.strategy); break;
      case 'commit': {
        if (op.branch) this.checkout(op.branch);
        const sha = this.commit(op);
        r = { code: 0, stdout: sha, stderr: '' };
        break;
      }
      case 'add': r = this.git(['add', ...(op.paths ?? ['-A'])], f); break;
      case 'install': await this.install(op.options ?? {}); r = { code: 0, stdout: '', stderr: '' }; break;
    }
    const res = { op, ...r };
    this.results.push(res);
    return res;
  }

  /**
   * Criss-cross construction: with branches `a` and `b` each ahead of their merge base, merge the tip of `b` into
   * `a` and the (old) tip of `a` into `b`, so that `a` and `b` then have two merge bases.
   */
  crissCross(a: string, b: string, strategy?: string): { code: number; stdout: string; stderr: string } {
    const ta = this.head(a);
    const tb = this.head(b);
    const s = strategy ? ['-s', strategy] : [];
    this.checkout(a);
    const r1 = this.git(['merge', '--no-edit', '--no-ff', ...s, tb], { allowFail: true });
    if (r1.code !== 0) { this.git(['add', '-A']); this.commitRaw(`merge ${b} into ${a}`); }
    this.checkout(b);
    const r2 = this.git(['merge', '--no-edit', '--no-ff', ...s, ta], { allowFail: true });
    if (r2.code !== 0) { this.git(['add', '-A']); this.commitRaw(`merge ${a} into ${b}`); }
    const bases = this.git(['merge-base', '--all', a, b]).stdout.trim().split('\n').filter(Boolean);
    return { code: 0, stdout: bases.join('\n'), stderr: `${r1.stdout}${r2.stdout}` };
  }

  /** `git ls-files -s` parsed. */
  lsFilesStage(): StageEntry[] {
    const out = this.git(['ls-files', '-s', '-z']).stdout;
    return out.split('\0').filter(Boolean).map((rec) => {
      const tab = rec.indexOf('\t');
      const [mode, sha, stage] = rec.slice(0, tab).split(' ');
      return { mode: mode!, sha: sha!, stage: Number(stage), path: rec.slice(tab + 1) };
    });
  }
  lsFilesStageText(): string { return this.git(['ls-files', '-s']).stdout; }
  unmerged(): string[] { return [...new Set(this.lsFilesStage().filter((e) => e.stage > 0).map((e) => e.path))].sort(); }
  showStage(stage: number, p: string): string | undefined {
    const r = this.git(['show', `:${stage}:${p}`], { allowFail: true });
    return r.code === 0 ? r.stdout : undefined;
  }
  showRev(rev: string, p: string): string | undefined {
    const r = this.git(['show', `${rev}:${p}`], { allowFail: true });
    return r.code === 0 ? r.stdout : undefined;
  }
  mergeState(): MergeState | undefined { return readState(this.gitDir()); }
  status(): string { return this.git(['status', '--porcelain']).stdout; }

  cleanup(): void { rmSync(dirname(this.dir), { recursive: true, force: true }); }
}

/** Environment for reproducible git runs. */
export function sandboxEnv(home: string): NodeJS.ProcessEnv {
  return {
    HOME: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: join(home, '.gitconfig-none'),
    GIT_AUTHOR_NAME: 'Sandbox Author', GIT_AUTHOR_EMAIL: 'author@example.test',
    GIT_COMMITTER_NAME: 'Sandbox Committer', GIT_COMMITTER_EMAIL: 'committer@example.test',
    GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  };
}

/** Run `fn` with process.env temporarily extended (code under test calls git through src/vcs/git.ts). */
export async function withEnv<T>(env: NodeJS.ProcessEnv, fn: () => Promise<T> | T): Promise<T> {
  const saved: NodeJS.ProcessEnv = {};
  const keys = Object.keys(env);
  for (const k of keys) saved[k] = process.env[k];
  Object.assign(process.env, env);
  try { return await fn(); } finally {
    for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
}
