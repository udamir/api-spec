/**
 * Golden files for human-readable artefacts (`test/e2e/golden/`): the text is normalized first (commit ids → stable
 * `<sha:label>` placeholders, temporary paths → `<label>`, the release version → `<aspec-version>`), then compared byte for byte. `UPDATE_GOLDEN=1` rewrites the
 * golden files instead; a missing golden file fails unless it is being written.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vite-plus/test';
import packageJson from '../../../package.json' with { type: 'json' };

export const GOLDEN_DIR = fileURLToPath(new URL('../golden/', import.meta.url));

/** Whether this run rewrites golden files (`UPDATE_GOLDEN=1`). */
export function updatingGolden(): boolean {
  return process.env['UPDATE_GOLDEN'] === '1';
}

const FULL_SHA = /\b[0-9a-f]{40}\b/g;
/** The shortest abbreviation of a commit id that is replaced (git's default abbreviation is 7). */
const MIN_ABBREV = 7;

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replaces run-specific values with placeholders. Commit ids are registered with a label (`base`, `T1`) and replaced in
 * full or abbreviated (7+ characters) form; any other 40-hex id becomes `<sha:?N>` in order of appearance. Paths are
 * registered with a label and replaced longest first, including their `/private` alias on macOS.
 */
export class Normalizer {
  private readonly shas = new Map<string, string>();
  private readonly paths = new Map<string, string>();

  /** Registers a commit id; its placeholder is `<sha:label>`. */
  sha(label: string, id: string): this {
    if (!/^[0-9a-f]{40}$/.test(id)) throw new Error(`not a commit id: ${id}`);
    this.shas.set(id, label);
    return this;
  }

  /** Registers a directory; it is written as `<label>`. */
  path(label: string, dir: string): this {
    this.paths.set(dir, label);
    if (dir.startsWith('/private/')) this.paths.set(dir.slice('/private'.length), label);
    return this;
  }

  apply(text: string): string {
    // The release version stamped into JSON reports.
    let out = text.replaceAll(`"aspecVersion": "${packageJson.version}"`, '"aspecVersion": "<aspec-version>"');
    const paths = [...this.paths].sort(([a], [b]) => b.length - a.length);
    for (const [dir, label] of paths) out = out.replaceAll(dir, `<${label}>`);
    for (const [id, label] of this.shas) {
      const abbreviated = new RegExp(
        `\\b${escapeRegExp(id.slice(0, MIN_ABBREV))}[0-9a-f]{0,${40 - MIN_ABBREV}}\\b`,
        'g',
      );
      out = out.replaceAll(abbreviated, (match) => (id.startsWith(match) ? `<sha:${label}>` : match));
    }
    const unknown = new Map<string, string>();
    return out.replaceAll(FULL_SHA, (match) => {
      const label = unknown.get(match) ?? `<sha:?${unknown.size + 1}>`;
      unknown.set(match, label);
      return label;
    });
  }
}

/** Compares `text` with `test/e2e/golden/<name>`, or writes it there with `UPDATE_GOLDEN=1`. */
export async function expectGolden(name: string, text: string): Promise<void> {
  const file = join(GOLDEN_DIR, name);
  if (updatingGolden()) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
    return;
  }
  if (!existsSync(file)) throw new Error(`golden file ${name} is missing: run the e2e suite with UPDATE_GOLDEN=1`);
  expect(text, `golden file ${name} differs (UPDATE_GOLDEN=1 rewrites it)`).toBe(await readFile(file, 'utf8'));
}
