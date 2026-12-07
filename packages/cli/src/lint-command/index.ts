// The command group `aspec lint` runs (formerly the `fast-lint` command): `run(argv, io)` with `argv` in the group's
// own form (`lint <documents..>`, `explain <id>`, `migrate`, `config print`), the process IO, and the compile cache
// directory the process entry enables before it loads the command.

export { compileCacheDirectory } from './cacheDir.ts';
export { EXIT_ERROR, EXIT_INTERNAL, EXIT_MISSING } from './failure.ts';
export { processIO, type CliIO } from './io.ts';
export { run, type RunHooks } from './run.ts';
