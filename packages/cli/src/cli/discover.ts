/// <reference types="vite-plus/client" />
/**
 * Command discovery: every module in `src/cli/commands/` (tests excluded) registers one command.
 * - Built (`vp pack`) and under test (Vite), `import.meta.glob` is resolved at build time, so the bundle holds every
 *   command without a file-system scan.
 * - Run from source by plain Node (`pnpm aspec`), `import.meta.glob` does not exist; the folder is read and each module
 *   imported (Node strips the types).
 * Modules come in file-name order (code point).
 */
import { readdir } from 'node:fs/promises';
import { codePointCompare } from '../util/index.ts';
import type { CommandModule } from './context.ts';

/** Returns the command modules by path; throws where `import.meta.glob` is unavailable. */
export type CommandGlob = () => Readonly<Record<string, CommandModule>>;

const viteGlob: CommandGlob = () =>
  import.meta.glob<CommandModule>(['./commands/*.ts', '!./commands/*.test.ts'], { eager: true });

const COMMANDS_DIRECTORY = new URL('./commands/', import.meta.url);

/** Whether an imported module has the command shape. */
export function isCommandModule(value: unknown): value is CommandModule {
  return typeof value === 'object' && value !== null && 'register' in value && typeof value.register === 'function';
}

function isCommandFile(name: string): boolean {
  return /\.(ts|mjs|js)$/.test(name) && !/\.(test|d)\.[a-z]+$/.test(name);
}

async function importDirectory(directory: URL): Promise<readonly CommandModule[]> {
  const names = (await readdir(directory)).filter(isCommandFile).sort(codePointCompare);
  const modules: readonly unknown[] = await Promise.all(names.map((name) => import(new URL(name, directory).href)));
  return modules.filter(isCommandModule);
}

/** The command modules, in file-name order. */
export async function discoverCommands(
  glob: CommandGlob = viteGlob,
  directory: URL = COMMANDS_DIRECTORY,
): Promise<readonly CommandModule[]> {
  let found: Readonly<Record<string, CommandModule>>;
  try {
    found = glob();
  } catch {
    return importDirectory(directory);
  }
  return Object.values(found);
}
