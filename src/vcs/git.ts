import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

/** The only module that runs git (DD §6.18). Allow-listed commands only. */
const ALLOWED = new Set([
  'rev-parse', 'ls-files', 'show', 'ls-tree', 'diff', 'log', 'cat-file', 'rev-list', 'merge-base', 'hash-object', 'update-index', 'add', 'config', 'merge-file',
  // harness-only (test sandbox builder):
  'init', 'commit', 'checkout', 'merge', 'rebase', 'cherry-pick', 'revert', 'branch', 'switch', 'reset', 'status', 'mv', 'rm', 'tag', 'stash',
  // entity-model change workflow (EMD §13.2: masked mergeability, prepare commits; track W)
  'merge-tree', 'write-tree', 'commit-tree', 'mktree', 'update-ref', 'symbolic-ref', 'read-tree', 'for-each-ref',
  // entity-model rebase (EMD §13.6 step 2: the replay runs in a temporary worktree; track R)
  'worktree',
]);

export interface GitResult { stdout: string; stderr: string; code: number }

export function git(cwd: string, args: string[], opts: { input?: string; env?: Record<string, string>; allowFail?: boolean; maxBuffer?: number } = {}): Promise<GitResult> {
  if (!ALLOWED.has(args[0]!)) throw new Error(`git command not allowed: ${args[0]}`);
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, {
      cwd,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...opts.env },
      maxBuffer: opts.maxBuffer ?? 512 * 1024 * 1024,
      encoding: 'utf8',
    }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : 1) : 0;
      if (err && !opts.allowFail) reject(Object.assign(new Error(`git ${args.join(' ')} failed (${code}): ${stderr}`), { code, stdout, stderr }));
      else resolve({ stdout, stderr, code });
    });
    if (opts.input !== undefined) child.stdin?.end(opts.input);
  });
}

export async function gitBuffer(cwd: string, args: string[]): Promise<Buffer> {
  if (!ALLOWED.has(args[0]!)) throw new Error(`git command not allowed: ${args[0]}`);
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, encoding: 'buffer', maxBuffer: 512 * 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } }, (err, stdout) => {
      if (err) reject(err); else resolve(stdout as Buffer);
    });
  });
}

/** One long-lived `git cat-file --batch` process per run (proposal P-6). */
export class CatFileBatch {
  private proc: ChildProcessWithoutNullStreams;
  private buf = Buffer.alloc(0);
  private queue: { resolve: (b: Buffer | undefined) => void; reject: (e: Error) => void }[] = [];
  constructor(cwd: string) {
    this.proc = spawn('git', ['cat-file', '--batch'], { cwd, env: { ...process.env, LC_ALL: 'C' } });
    this.proc.stdout.on('data', (d: Buffer) => { this.buf = Buffer.concat([this.buf, d]); this.drain(); });
    this.proc.on('error', (e) => { for (const q of this.queue) q.reject(e); this.queue = []; });
  }
  private drain(): void {
    for (;;) {
      if (!this.queue.length) return;
      const nl = this.buf.indexOf(10);
      if (nl < 0) return;
      const header = this.buf.subarray(0, nl).toString('utf8');
      if (header.endsWith(' missing')) {
        this.buf = this.buf.subarray(nl + 1);
        this.queue.shift()!.resolve(undefined);
        continue;
      }
      const size = Number(header.split(' ')[2]);
      if (this.buf.length < nl + 1 + size + 1) return;
      const content = Buffer.from(this.buf.subarray(nl + 1, nl + 1 + size));
      this.buf = this.buf.subarray(nl + 1 + size + 1);
      this.queue.shift()!.resolve(content);
    }
  }
  read(spec: string): Promise<Buffer | undefined> {
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
      this.proc.stdin.write(spec + '\n');
    });
  }
  close(): void { this.proc.stdin.end(); }
}

export async function gitDir(cwd: string): Promise<string> {
  const r = await git(cwd, ['rev-parse', '--absolute-git-dir']);
  return r.stdout.trim();
}
export async function gitPath(cwd: string, name: string): Promise<string> {
  const r = await git(cwd, ['rev-parse', '--git-path', name]);
  const p = r.stdout.trim();
  return p.startsWith('/') ? p : `${cwd}/${p}`;
}
export async function isWorkTree(cwd: string): Promise<boolean> {
  const r = await git(cwd, ['rev-parse', '--is-inside-work-tree'], { allowFail: true });
  return r.code === 0 && r.stdout.trim() === 'true';
}
export async function repoRoot(cwd: string): Promise<string> {
  return (await git(cwd, ['rev-parse', '--show-toplevel'])).stdout.trim();
}
