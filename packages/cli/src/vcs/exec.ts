/**
 * Running git: the only place in aspec that starts a git process (AD §16.1). No shell, an isolated environment
 * (`LC_ALL=C`, no prompts, no inherited `GIT_*` variables, and for plumbing no system or global configuration), and
 * typed errors: a missing git, directory or repository is exit 3, any other failure exit 4.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { devNull } from 'node:os';
import { AspecError } from '../util/index.ts';

export interface GitContext {
  /** Working directory of every command */
  readonly cwd: string;
  /** git executable (default `git` on PATH) */
  readonly binary?: string;
}

export interface GitRunOptions {
  /** Bytes written to stdin */
  readonly input?: string | Uint8Array;
  /** Exit codes that are results rather than failures (0 always is) */
  readonly okExitCodes?: readonly number[];
  /** Ignore system and global configuration (default true); user identity and drivers need `false` */
  readonly isolated?: boolean;
  /** Extra environment variables */
  readonly env?: Readonly<Record<string, string>>;
}

export interface GitOutput {
  readonly exitCode: number;
  readonly stdout: Buffer;
  readonly stderr: string;
}

/** The environment of a git process: inherited minus `GIT_*`, plus aspec's fixed settings. */
export function gitEnv(isolated: boolean, extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('GIT_')) env[key] = value;
  }
  Object.assign(env, { LC_ALL: 'C', LANG: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat' });
  if (isolated) Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull });
  return Object.assign(env, extra);
}

function spawnError(ctx: GitContext, cause: Error): AspecError {
  const template = existsSync(ctx.cwd) ? 'git-missing' : 'directory-missing';
  return new AspecError('missing', { rule: 'RT-002', template }, { cause });
}

/** The error for a git command that exited with an unexpected code. */
export function gitFailure(args: readonly string[], output: GitOutput): AspecError {
  if (/not a git repository/i.test(output.stderr)) {
    return new AspecError('missing', { rule: 'RT-002', template: 'not-a-repository' });
  }
  return new AspecError('internal', {
    rule: 'RT-001',
    template: 'git-failed',
    actual: { command: args[0] ?? '', exitCode: output.exitCode, stderr: output.stderr.trim() },
  });
}

/** Runs `git <args>` and collects its output; rejects with an `AspecError` on failure. */
export function runGit(ctx: GitContext, args: readonly string[], options: GitRunOptions = {}): Promise<GitOutput> {
  return new Promise((resolve, reject) => {
    const child = spawn(ctx.binary ?? 'git', args, {
      cwd: ctx.cwd,
      env: gitEnv(options.isolated ?? true, options.env),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', (error) => reject(spawnError(ctx, error)));
    child.on('close', (code) => {
      const output = { exitCode: code ?? -1, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr).toString() };
      const ok = output.exitCode === 0 || (options.okExitCodes ?? []).includes(output.exitCode);
      if (ok) resolve(output);
      else reject(gitFailure(args, output));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(options.input);
  });
}

/** stdout as UTF-8 text. */
export function text(output: GitOutput): string {
  return output.stdout.toString('utf8');
}

/** stdout's first line (commands that print one value). */
export function firstLine(output: GitOutput): string {
  const value = text(output);
  const end = value.indexOf('\n');
  return end < 0 ? value : value.slice(0, end);
}

/** Records of `-z` output (the empty tail is dropped). */
export function splitNul(value: string): string[] {
  const records = value.split('\0');
  if (records.at(-1) === '') records.pop();
  return records;
}

const REVISION = /^[^\s\0~^:?*[\\-][^\s\0]*$/;

/**
 * Refuses revision names that could be read as options or that git would misparse; returns the name.
 * Revision suffixes (`~2`, `^`, `^{commit}`) are allowed after the first character.
 */
export function checkRevision(revision: string): string {
  if (!REVISION.test(revision) || revision.includes('..')) {
    throw new AspecError('config', { rule: 'IN-006', template: 'invalid-revision', actual: revision });
  }
  return revision;
}
