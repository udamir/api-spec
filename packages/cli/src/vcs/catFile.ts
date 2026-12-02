/**
 * One long-lived `git cat-file --batch` process per store: objects are requested by name (`<oid>` or `<rev>:<path>`)
 * and answered in order, so thousands of reads cost one process.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { AspecError } from '../util/index.ts';
import { gitEnv, type GitContext } from './exec.ts';

export interface CatFileReader {
  /** Content of the object, or `undefined` when it does not exist. */
  read(object: string): Promise<Uint8Array | undefined>;
  /** Ends the process; pending reads still complete. */
  close(): Promise<void>;
}

interface Pending {
  readonly resolve: (value: Uint8Array | undefined) => void;
  readonly reject: (error: Error) => void;
}

interface Parsed {
  readonly consumed: number;
  readonly value: Uint8Array | undefined;
}

const NEWLINE = 10;

/** One answer at the start of `buffer`, or `undefined` while it is incomplete. */
export function parseBatchAnswer(buffer: Buffer): Parsed | undefined {
  const end = buffer.indexOf(NEWLINE);
  if (end < 0) return undefined;
  const header = buffer.subarray(0, end).toString('utf8');
  if (/ (missing|ambiguous)$/.test(header)) return { consumed: end + 1, value: undefined };
  const size = Number(header.slice(header.lastIndexOf(' ') + 1));
  const total = end + 1 + size + 1;
  if (buffer.length < total) return undefined;
  return { consumed: total, value: new Uint8Array(buffer.subarray(end + 1, end + 1 + size)) };
}

class BatchReader implements CatFileReader {
  readonly #process: ChildProcessWithoutNullStreams;
  readonly #queue: Pending[] = [];
  readonly #exited: Promise<AspecError>;
  #buffer: Buffer = Buffer.alloc(0);
  #failure: AspecError | undefined;

  constructor(ctx: GitContext) {
    this.#process = spawn(ctx.binary ?? 'git', ['cat-file', '--batch'], { cwd: ctx.cwd, env: gitEnv(true) });
    this.#process.stdout.on('data', (chunk: Buffer) => this.#receive(chunk));
    this.#process.stdin.on('error', () => undefined);
    this.#exited = new Promise((resolve) => {
      this.#process.on('error', () => resolve(new AspecError('missing', { rule: 'RT-002', template: 'git-missing' })));
      this.#process.on('close', () =>
        resolve(new AspecError('internal', { rule: 'RT-001', template: 'git-failed', actual: 'cat-file' })),
      );
    });
    void this.#exited.then((failure) => this.#fail(failure));
  }

  read(object: string): Promise<Uint8Array | undefined> {
    if (this.#failure !== undefined) return Promise.reject(this.#failure);
    if (/[\n\0]/.test(object)) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
      this.#queue.push({ resolve, reject });
      this.#process.stdin.write(`${object}\n`);
    });
  }

  async close(): Promise<void> {
    this.#process.stdin.end();
    await this.#exited;
  }

  #receive(chunk: Buffer): void {
    this.#buffer = this.#buffer.length === 0 ? chunk : Buffer.concat([this.#buffer, chunk]);
    for (let pending = this.#queue[0]; pending !== undefined; pending = this.#queue[0]) {
      const answer = parseBatchAnswer(this.#buffer);
      if (answer === undefined) return;
      this.#buffer = this.#buffer.subarray(answer.consumed);
      this.#queue.shift();
      pending.resolve(answer.value);
    }
  }

  #fail(failure: AspecError): void {
    this.#failure = failure;
    for (const pending of this.#queue.splice(0)) pending.reject(failure);
  }
}

/** Starts a `cat-file --batch` reader in the repository at `ctx.cwd`. */
export function openCatFile(ctx: GitContext): CatFileReader {
  return new BatchReader(ctx);
}
