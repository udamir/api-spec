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

/** The bytes the answer at the start of `buffer` needs, once its header is there. */
function answerLength(buffer: Buffer): number {
  const end = buffer.indexOf(NEWLINE);
  if (end < 0) return 0;
  return end + 1 + Number(buffer.subarray(0, end).toString('utf8').split(' ').at(-1)) + 1;
}

/**
 * The answers in a stream of `cat-file --batch` output chunks. Chunks are kept apart until the answer they belong to is
 * complete, then joined once: reading a large object costs linear time, not one copy of the body per chunk.
 */
export class AnswerStream {
  #chunks: Buffer[] = [];
  #length = 0;
  /** Bytes the next answer needs before parsing is worth trying again */
  #needed = 0;

  /** The answers the chunk completes, in order. */
  push(chunk: Buffer): (Uint8Array | undefined)[] {
    this.#chunks.push(chunk);
    this.#length += chunk.length;
    if (this.#length < this.#needed) return [];
    let buffer = Buffer.concat(this.#chunks, this.#length);
    const answers: (Uint8Array | undefined)[] = [];
    for (let answer = parseBatchAnswer(buffer); answer !== undefined; answer = parseBatchAnswer(buffer)) {
      answers.push(answer.value);
      buffer = buffer.subarray(answer.consumed);
    }
    this.#chunks = [buffer];
    this.#length = buffer.length;
    this.#needed = answerLength(buffer);
    return answers;
  }
}

class BatchReader implements CatFileReader {
  readonly #process: ChildProcessWithoutNullStreams;
  readonly #queue: Pending[] = [];
  readonly #exited: Promise<AspecError>;
  readonly #answers = new AnswerStream();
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
    const answers = this.#answers.push(chunk);
    // git answers only what was asked, in order: every answer has its pending read
    this.#queue.splice(0, answers.length).forEach((pending, index) => pending.resolve(answers[index]));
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
