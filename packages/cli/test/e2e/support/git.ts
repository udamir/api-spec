/**
 * Git operations of the scenario through the real git CLI (the commands a developer or CI job types), in the
 * controlled environment, with commit and tag dates from the scenario's clock.
 */
import { describeRun, runProcess, type ProcessResult } from './process.ts';
import type { CommitClock } from './env.ts';

export interface GitOptions {
  /** Exit codes that are not failures (default: only 0) */
  readonly ok?: readonly number[];
  /** Commit with the next date of the clock (commit, merge, tag, rebase) */
  readonly dated?: boolean;
  readonly input?: string;
}

/** A working directory (a clone, or the bare origin) driven through `git`. */
export class GitRepo {
  readonly dir: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly clock: CommitClock;

  constructor(dir: string, env: NodeJS.ProcessEnv, clock: CommitClock) {
    this.dir = dir;
    this.env = env;
    this.clock = clock;
  }

  /** Runs `git <args>` here; an unexpected exit code throws with the command's output. */
  async run(args: readonly string[], options: GitOptions = {}): Promise<ProcessResult> {
    const env = options.dated === true ? { ...this.env, ...this.clock.nextEnv() } : this.env;
    const result = await runProcess('git', args, {
      cwd: this.dir,
      env,
      ...(options.input === undefined ? {} : { input: options.input }),
    });
    if (![0, ...(options.ok ?? [])].includes(result.exitCode)) throw new Error(describeRun(result));
    return result;
  }

  /** The trimmed standard output of `git <args>`. */
  async text(args: readonly string[]): Promise<string> {
    return (await this.run(args)).stdout.trim();
  }

  /** Stages everything (`git add --all`) and commits; returns the new commit id. */
  async commitAll(message: string): Promise<string> {
    await this.run(['add', '--all']);
    await this.run(['commit', '--quiet', '-m', message], { dated: true });
    return this.rev('HEAD');
  }

  /** Full commit id of a revision. */
  rev(revision: string): Promise<string> {
    return this.text(['rev-parse', '--verify', `${revision}^{commit}`]);
  }

  /** An annotated tag on HEAD. */
  async tag(name: string, message: string): Promise<void> {
    await this.run(['tag', '--annotate', name, '-m', message], { dated: true });
  }

  async push(args: readonly string[]): Promise<void> {
    await this.run(['push', '--quiet', ...args]);
  }

  async fetch(): Promise<void> {
    await this.run(['fetch', '--quiet', '--tags', 'origin']);
  }

  /** Creates a branch at `from` and checks it out. */
  async branch(name: string, from: string): Promise<void> {
    await this.run(['switch', '--quiet', '--create', name, from]);
  }

  async switch(name: string): Promise<void> {
    await this.run(['switch', '--quiet', name]);
  }

  /** `git merge --no-ff` (the MR merge); returns the exit code (1: conflicts). */
  async mergeNoFf(revision: string, message: string): Promise<number> {
    return (await this.run(['merge', '--no-ff', '-m', message, revision], { ok: [1], dated: true })).exitCode;
  }

  /** `git status --porcelain` lines. */
  async status(): Promise<string[]> {
    const out = await this.text(['status', '--porcelain', '--untracked-files=all']);
    return out === '' ? [] : out.split('\n');
  }

  /** The refs of a remote as `<id> <ref>` lines (`git ls-remote`). */
  async lsRemote(remote = 'origin'): Promise<Map<string, string>> {
    const out = await this.text(['ls-remote', remote]);
    return new Map(
      out
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => {
          const [id = '', ref = ''] = line.split('\t');
          return [ref, id];
        }),
    );
  }
}
