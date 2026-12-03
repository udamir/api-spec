/// <reference types="vite-plus/client" />
/**
 * Command discovery: every module in `src/cli/commands/` (tests excluded) registers one command, and its file name is
 * the command's name (the metadata discovery reads without importing anything).
 * - Built (`vp pack`) and under test (Vite), `import.meta.glob` is resolved at build time into one lazy loader per
 *   file: each command module and its dependencies are a chunk of their own, imported only when needed.
 * - Run from source by plain Node (`pnpm aspec`), `import.meta.glob` does not exist; the folder is read and the needed
 *   modules imported (Node strips the types).
 *
 * Startup cost (AD UC-19: the merge driver is one process per file): only the module of the command being run is
 * imported. Every module is imported when no file carries the command's name (help, an unknown command, or a module
 * that registers a command under another name), so commander still sees every command there. Modules come in
 * file-name order (code point).
 */
import { readdir } from 'node:fs/promises';
import { codePointCompare } from '../util/index.ts';
import type { CommandModule } from './context.ts';

/** Imports one command module. */
export type CommandLoader = () => Promise<unknown>;

/** Returns a loader per command module path; throws where `import.meta.glob` is unavailable. */
export type CommandGlob = () => Readonly<Record<string, CommandLoader>>;

const viteGlob: CommandGlob = () => import.meta.glob(['./commands/*.ts', '!./commands/*.test.ts']);

const COMMANDS_DIRECTORY = new URL('./commands/', import.meta.url);

export interface DiscoverOptions {
  /** The command being run (from argv); `undefined` imports every module */
  readonly command?: string | undefined;
  readonly glob?: CommandGlob;
  /** The folder read when the glob is unavailable */
  readonly directory?: URL;
}

/** Whether an imported module has the command shape. */
export function isCommandModule(value: unknown): value is CommandModule {
  return typeof value === 'object' && value !== null && 'register' in value && typeof value.register === 'function';
}

function isCommandFile(name: string): boolean {
  return /\.(ts|mjs|js)$/.test(name) && !/\.(test|d)\.[a-z]+$/.test(name);
}

/** The command name a module path stands for: its file name without folder and extension. */
export function commandNameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.[a-z]+$/, '');
}

function directoryLoaders(directory: URL): Promise<Readonly<Record<string, CommandLoader>>> {
  return readdir(directory).then((names) =>
    Object.fromEntries(
      names.filter(isCommandFile).map((name) => [name, () => import(new URL(name, directory).href)] as const),
    ),
  );
}

/** The loaders to run: the one named after the command, or every loader when none is. */
function selected(loaders: Readonly<Record<string, CommandLoader>>, command: string | undefined): CommandLoader[] {
  const entries = Object.entries(loaders).sort(([a], [b]) => codePointCompare(a, b));
  const named = entries.filter(([path]) => commandNameOf(path) === command);
  return (named.length > 0 ? named : entries).map(([, load]) => load);
}

/** The command modules to register, in file-name order. */
export async function discoverCommands(options: DiscoverOptions = {}): Promise<readonly CommandModule[]> {
  let loaders: Readonly<Record<string, CommandLoader>>;
  try {
    loaders = (options.glob ?? viteGlob)();
  } catch {
    loaders = await directoryLoaders(options.directory ?? COMMANDS_DIRECTORY);
  }
  const modules = await Promise.all(selected(loaders, options.command).map((load) => load()));
  return modules.filter(isCommandModule);
}

/** Global options that take a value (`--report <fmt>`, `--cwd <dir>`): their value is not the command name. */
const VALUED_GLOBALS: ReadonlySet<string> = new Set(['--report', '--cwd']);

/**
 * The command name in argv as commander reads it: the first argument that is neither an option nor the value of a
 * global option (`--report json`; `--report=json` is one argument). Discovery only; commander still parses argv.
 */
export function commandOf(argv: readonly string[]): string | undefined {
  let value = false;
  for (const item of argv) {
    if (!value && !item.startsWith('-')) return item;
    value = !value && VALUED_GLOBALS.has(item);
  }
  return undefined;
}
