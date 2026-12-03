#!/usr/bin/env node
/**
 * Process entry of `aspec`: binds `run` to argv, the console and the exit code. Everything else is in `run.ts`.
 * SIGINT and SIGTERM end the process with 130 (cancellation, AD §16.7). A signal that arrives while a commit is writing
 * files waits until the commit has finished (or rolled back), so a cancelled writer leaves the old tree or the new one;
 * a hard kill in that window leaves a journal that the next command rolls back.
 */
import { commitInFlight } from '../txn/index.ts';
import { processIo } from './io.ts';
import { run } from './run.ts';

const COMMIT_POLL_MS = 10;

function cancel(): void {
  if (!commitInFlight()) process.exit(130);
  setTimeout(cancel, COMMIT_POLL_MS);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, cancel);

const result = await run(process.argv.slice(2), processIo());
process.exitCode = result.exitCode;
