/**
 * Vitest global setup of the e2e project: builds the CLI once (`vp pack` → `dist/aspec.mjs`) when it is missing or
 * older than any source it is built from, so every e2e test runs the CLI exactly as a user does.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { BUILT_CLI, PACKAGE } from '../../support/builtCli.ts';

/** Inputs of the build besides `src/`. */
const BUILD_INPUTS = ['package.json', 'vite.config.ts', 'tsconfig.json'];

/** The newest modification time (ms) of the files under `dir`, test files left out. */
function newestUnder(dir: string): number {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestUnder(path));
    else if (!entry.name.endsWith('.test.ts')) newest = Math.max(newest, statSync(path).mtimeMs);
  }
  return newest;
}

/** Whether `dist/aspec.mjs` is missing or older than a source file or a build input. */
export function isBuildStale(): boolean {
  if (!existsSync(BUILT_CLI)) return true;
  const built = statSync(BUILT_CLI).mtimeMs;
  const inputs = BUILD_INPUTS.map((file) => statSync(join(PACKAGE, file)).mtimeMs);
  return Math.max(newestUnder(join(PACKAGE, 'src')), ...inputs) > built;
}

/**
 * `@api-spec/yaml` (the CLI's YAML reader, also `@api-spec/lint`'s), `@api-spec/jv` and `@api-spec/lint` (for `aspec lint`), which
 * the built CLI imports from their `dist`, as a user installs them, in dependency order. Each builds in about a second,
 * so they are always rebuilt rather than checked for staleness.
 */
const WORKSPACE_PACKAGES = ['yaml', 'jv', 'lint'].map((name) => join(PACKAGE, '..', name));

/** Builds `@api-spec/yaml`, `@api-spec/jv` and `@api-spec/lint`, then the CLI when it is stale. */
export default function setup(): void {
  for (const dir of WORKSPACE_PACKAGES)
    execFileSync('pnpm', ['exec', 'vp', 'pack'], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
  if (!isBuildStale()) return;
  execFileSync('pnpm', ['exec', 'vp', 'pack'], { cwd: PACKAGE, stdio: ['ignore', 'ignore', 'inherit'] });
}
