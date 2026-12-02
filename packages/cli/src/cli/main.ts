#!/usr/bin/env node
/**
 * Process entry of `aspec`: binds `run` to argv, the console and the exit code. Everything else is in `run.ts`.
 * SIGINT and SIGTERM end the process with 130 (cancellation, AD §16.7); writers are transactional, so nothing is
 * left half-written.
 */
import { processIo } from './io.ts';
import { run } from './run.ts';

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    process.exit(130);
  });
}

const result = await run(process.argv.slice(2), processIo());
process.exitCode = result.exitCode;
