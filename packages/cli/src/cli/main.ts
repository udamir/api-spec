#!/usr/bin/env node
/**
 * Process entry of `aspec`: binds `run` to argv, the console and the exit code. Everything else is in `run.ts`.
 * Node's compile cache is enabled before anything else is loaded (fast-lint's D-43, chapter 16 §16.2.6): every command
 * starts from cached code, `aspec lint` and its worker processes included (`NODE_DISABLE_COMPILE_CACHE=1` turns it off).
 * SIGINT and SIGTERM end the process with 130 (cancellation, AD §16.7). A signal that arrives while a commit is writing
 * files waits until the commit has finished (or rolled back), so a cancelled writer leaves the old tree or the new one;
 * a hard kill in that window leaves a journal that the next command rolls back.
 */
import module from 'node:module';

module.enableCompileCache();

const [{ processIo }, { run }] = await Promise.all([import('./io.ts'), import('./run.ts')]);

const COMMIT_POLL_MS = 10;

/**
 * Exits 130 unless a commit is writing files, else waits for it. The transaction module is imported here rather than at
 * start, so commands that never load it (`aspec lint`) start without it; a command that commits has it loaded already.
 */
function cancel(): void {
  void import('../txn/index.ts').then(({ commitInFlight }) => {
    if (!commitInFlight()) process.exit(130);
    setTimeout(cancel, COMMIT_POLL_MS);
  });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, cancel);

const result = await run(process.argv.slice(2), processIo());
process.exitCode = result.exitCode;
